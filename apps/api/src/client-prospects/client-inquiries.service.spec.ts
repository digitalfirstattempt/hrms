import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  CLIENT_INQUIRY_PUBLIC_PATH,
  INQUIRY_SOURCES,
  INQUIRY_SOURCE_LABEL,
  type Role,
} from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import {
  hashOnboardingToken,
  LINK_NOT_AVAILABLE,
} from '../client-onboarding/onboarding-token.js';
import {
  recordRoutedMove,
  routingCover,
} from '../clients/client-cover-leads.js';
import { createNotifications } from '../common/create-notifications.js';
import { clientInquiryScope, clientScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ClientInquiriesService,
  inquiryRoutedMessage,
  routeRuleMessage,
} from './client-inquiries.service.js';
import {
  INQUIRY_STAMP_STALE,
  INQUIRY_TOO_FAST,
  inquiryFormStamp,
} from './inquiry-form-stamp.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../clients/client-cover-leads.js', () => ({
  routingCover: vi.fn().mockResolvedValue(null),
  recordRoutedMove: vi.fn().mockResolvedValue(undefined),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const SECRET = 'a-test-secret-that-is-long-enough-for-the-check-0123456789';
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const as = (role: Role, n: number) => ({
  id: id(n),
  role,
  reportsToId: null,
  agencyId: AGENCY,
});
const BOSS = as('BOSS', 1);
const MANAGER = as('MANAGER', 2);
const TL = as('TL', 3);
const RECRUITER = as('RECRUITER', 4);
const person = { id: id(20), name: 'Deepa', role: 'RECRUITER' as Role };

const inquiryRow = (over: Record<string, unknown> = {}) => ({
  id: id(500),
  source: 'MANUAL',
  name: 'Deepa',
  company: 'Deepa Textiles',
  email: 'd@example.com',
  phone: null,
  message: 'Need staff',
  client: null,
  assignee: person,
  prospect: { id: id(600) },
  createdAt: new Date('2026-12-01T00:00:00Z'),
  ...over,
});

describe('inquiryRoutedMessage', () => {
  it('names the client when given', () => {
    expect(inquiryRoutedMessage('Deepa Textiles', 'WEBSITE', 'Acme')).toBe(
      `A client inquiry from Deepa Textiles about Acme (source ${INQUIRY_SOURCE_LABEL.WEBSITE}) was routed to you. Its prospect is yours.`,
    );
  });

  it('omits the client part when null', () => {
    const msg = inquiryRoutedMessage('Deepa Textiles', 'WEBSITE', null);
    expect(msg).not.toContain(' about ');
    expect(msg).toContain('A client inquiry from Deepa Textiles (source');
  });
});

describe('routeRuleMessage', () => {
  it('uses the source wording for a source rule', () => {
    expect(routeRuleMessage({ source: 'WEBSITE' })).toBe(
      `You now handle client inquiries with source ${INQUIRY_SOURCE_LABEL.WEBSITE}.`,
    );
  });

  it('uses the client wording for a client rule', () => {
    expect(routeRuleMessage({ client: 'Acme' })).toBe(
      'You now handle client inquiries about Acme.',
    );
  });
});

describe('ClientInquiriesService', () => {
  type Fn = ReturnType<typeof vi.fn>;
  let inquiryFindMany: Fn;
  let inquiryCount: Fn;
  let clientFindFirst: Fn;
  let clientFindFirstOrThrow: Fn;
  let userFindFirst: Fn;
  let routeFindMany: Fn;
  let routeFindUnique: Fn;
  let routeCount: Fn;
  let agencyFindFirst: Fn;
  let agencyFindUniqueOrThrow: Fn;
  let agencyUpdate: Fn;
  let settingsGet: Fn;
  let transaction: Fn;
  let tx: {
    clientInquiry: { create: Fn; findUniqueOrThrow: Fn };
    clientProspect: { create: Fn };
    clientProspectChange: { create: Fn };
    clientInquiryRoute: { findUnique: Fn; upsert: Fn; deleteMany: Fn };
    clientInquiryRouteChange: { create: Fn };
  };
  let service: ClientInquiriesService;
  const notifications = vi.mocked(createNotifications);
  const cover = vi.mocked(routingCover);
  const routedMove = vi.mocked(recordRoutedMove);

  beforeEach(() => {
    vi.clearAllMocks();
    cover.mockResolvedValue(null);
    inquiryFindMany = vi.fn().mockResolvedValue([inquiryRow()]);
    inquiryCount = vi.fn().mockResolvedValue(1);
    clientFindFirst = vi.fn().mockResolvedValue({ id: id(10), name: 'Acme' });
    clientFindFirstOrThrow = vi
      .fn()
      .mockResolvedValue({ managerId: null, inquiryRoute: null });
    userFindFirst = vi.fn().mockImplementation(({ where }) =>
      // activeEmployee looks up by id; the Owner fallback has no id.
      Promise.resolve(where.id ? { id: where.id } : { id: id(1) }),
    );
    routeFindMany = vi.fn().mockResolvedValue([]);
    routeFindUnique = vi.fn().mockResolvedValue(null);
    routeCount = vi.fn().mockResolvedValue(0);
    agencyFindFirst = vi.fn();
    agencyFindUniqueOrThrow = vi
      .fn()
      .mockResolvedValue({ clientInquiryTokenHash: null });
    agencyUpdate = vi.fn().mockResolvedValue({});
    settingsGet = vi.fn().mockResolvedValue(true);
    tx = {
      clientInquiry: {
        create: vi.fn().mockResolvedValue({ id: id(500) }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(inquiryRow()),
      },
      clientProspect: { create: vi.fn().mockResolvedValue({ id: id(600) }) },
      clientProspectChange: { create: vi.fn().mockResolvedValue({}) },
      clientInquiryRoute: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      clientInquiryRouteChange: { create: vi.fn().mockResolvedValue({}) },
    };
    transaction = vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => unknown)(tx)
        : Promise.all(arg as unknown[]),
    );
    const prisma = {
      clientInquiry: { findMany: inquiryFindMany, count: inquiryCount },
      client: {
        findFirst: clientFindFirst,
        findFirstOrThrow: clientFindFirstOrThrow,
      },
      user: { findFirst: userFindFirst },
      clientInquiryRoute: {
        findMany: routeFindMany,
        findUnique: routeFindUnique,
        count: routeCount,
      },
      agency: {
        findFirst: agencyFindFirst,
        findUniqueOrThrow: agencyFindUniqueOrThrow,
        update: agencyUpdate,
      },
      $transaction: transaction,
    } as unknown as PrismaService;
    service = new ClientInquiriesService(
      prisma,
      { get: settingsGet } as unknown as AppSettingsService,
      { getOrThrow: () => SECRET } as unknown as ConfigService,
    );
  });

  describe('list', () => {
    const query = { page: 1, pageSize: 20 } as never;

    it('gives the Owner only the agency term', async () => {
      await service.list(BOSS, query);
      expect(inquiryFindMany.mock.calls[0]![0].where).toEqual({
        AND: [{ agencyId: AGENCY }],
      });
    });

    it('limits a TL to their own routed inquiries in their agency', async () => {
      await service.list(TL, query);
      const where = inquiryFindMany.mock.calls[0]![0].where;
      expect(where.AND[0]).toEqual({ agencyId: AGENCY, assigneeId: TL.id });
      expect(where.AND[0]).toEqual(clientInquiryScope(TL));
      expect(inquiryCount).toHaveBeenCalledWith({ where });
    });

    it('limits a Manager to the people below them, in their agency', async () => {
      await service.list(MANAGER, query);
      expect(inquiryFindMany.mock.calls[0]![0].where.AND[0]).toEqual(
        clientInquiryScope(MANAGER),
      );
      expect(inquiryFindMany.mock.calls[0]![0].where.AND[0].agencyId).toBe(
        AGENCY,
      );
    });

    it('keeps the tenant term for an Owner of another agency', async () => {
      const other = { ...BOSS, agencyId: id(9000) };
      await service.list(other, query);
      expect(inquiryFindMany.mock.calls[0]![0].where.AND[0]).toEqual({
        agencyId: id(9000),
      });
    });

    it('adds the source term only when given', async () => {
      await service.list(BOSS, {
        page: 1,
        pageSize: 20,
        source: 'WEBSITE',
      } as never);
      expect(inquiryFindMany.mock.calls[0]![0].where.AND).toContainEqual({
        source: 'WEBSITE',
      });
      expect(inquiryFindMany.mock.calls[0]![0].where.AND).toHaveLength(2);
    });

    it('ORs the four text columns for q, and not the phone', async () => {
      await service.list(BOSS, { page: 1, pageSize: 20, q: 'acme' } as never);
      const contains = { contains: 'acme', mode: 'insensitive' };
      expect(inquiryFindMany.mock.calls[0]![0].where.AND[1]).toEqual({
        OR: [
          { name: contains },
          { company: contains },
          { email: contains },
          { message: contains },
        ],
      });
    });

    it('paginates and orders stably', async () => {
      await service.list(BOSS, { page: 2, pageSize: 5 } as never);
      expect(inquiryFindMany.mock.calls[0]![0]).toMatchObject({
        skip: 5,
        take: 5,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
    });

    it('maps a null prospect to null, an id to the id, and hides the prospect key', async () => {
      inquiryFindMany.mockResolvedValue([
        inquiryRow({ prospect: null }),
        inquiryRow({ prospect: { id: 'p1' } }),
      ]);
      const res = await service.list(BOSS, query);
      expect(res.items[0]!.prospectId).toBeNull();
      expect(res.items[1]!.prospectId).toBe('p1');
      expect(res.items[0]!.createdAt).toBe('2026-12-01T00:00:00.000Z');
      expect(res.items[0]).not.toHaveProperty('prospect');
    });

    it('returns an empty page past the end with the total', async () => {
      inquiryFindMany.mockResolvedValue([]);
      inquiryCount.mockResolvedValue(14);
      const res = await service.list(BOSS, { page: 3, pageSize: 20 } as never);
      expect(res).toEqual({ items: [], total: 14, page: 3, pageSize: 20 });
    });
  });

  describe('create', () => {
    const dto = {
      source: 'MANUAL',
      name: 'Deepa',
      email: 'd@example.com',
      message: 'Need staff',
    } as never;

    it('is a 400 before any write for a client outside scope', async () => {
      clientFindFirst.mockResolvedValue(null);
      const err = await service
        .create(MANAGER, { ...(dto as object), clientId: id(99) } as never)
        .catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toBe('Choose one of your clients.');
      expect(transaction).not.toHaveBeenCalled();
      expect(clientFindFirst.mock.calls[0]![0].where).toEqual({
        AND: [
          { id: id(99), archivedAt: null },
          { agencyId: AGENCY },
          clientScope(MANAGER),
        ],
      });
    });

    it('stores a client inquiry, routes by the client rule and names the client', async () => {
      clientFindFirstOrThrow.mockResolvedValue({
        managerId: null,
        inquiryRoute: { assigneeId: id(20) },
      });
      tx.clientInquiry.findUniqueOrThrow.mockResolvedValue(
        inquiryRow({ client: { id: id(10), name: 'Acme' } }),
      );
      await service.create(MANAGER, {
        ...(dto as object),
        clientId: id(10),
      } as never);
      expect(clientFindFirstOrThrow.mock.calls[0]![0].where).toEqual({
        id: id(10),
        agencyId: AGENCY,
      });
      expect(tx.clientInquiry.create.mock.calls[0]![0].data).toMatchObject({
        clientId: id(10),
        agencyId: AGENCY,
        assigneeId: id(20),
      });
      expect(notifications.mock.calls[0]![1][0]!.message).toContain(
        'about Acme',
      );
    });

    it('writes a NEW prospect owned by the assignee and its first stage row', async () => {
      await service.create(BOSS, {
        ...(dto as object),
        company: 'Deepa Textiles',
        phone: '9876543210',
      } as never);
      expect(tx.clientProspect.create).toHaveBeenCalledWith({
        data: {
          agencyId: AGENCY,
          company: 'Deepa Textiles',
          contactName: 'Deepa',
          email: 'd@example.com',
          phone: '9876543210',
          source: 'MANUAL',
          notes: 'Need staff',
          ownerId: BOSS.id,
          inquiryId: id(500),
        },
        select: { id: true },
      });
      expect(tx.clientProspectChange.create).toHaveBeenCalledWith({
        data: { prospectId: id(600), toStage: 'NEW', changedById: BOSS.id },
      });
    });

    it('uses the name as the company when no company is given', async () => {
      await service.create(BOSS, dto);
      expect(tx.clientProspect.create.mock.calls[0]![0].data.company).toBe(
        'Deepa',
      );
    });

    it('sends everything to the caller when the caller is the Owner and no rule exists', async () => {
      await service.create(BOSS, dto);
      expect(tx.clientInquiry.create.mock.calls[0]![0].data).toMatchObject({
        assigneeId: BOSS.id,
        clientId: null,
        agencyId: AGENCY,
      });
      expect(userFindFirst).not.toHaveBeenCalled();
    });

    it('redirects to the covering person and records the routed move', async () => {
      const found = {
        id: id(70),
        fromUserId: BOSS.id,
        toUserId: id(71),
        createdById: id(72),
      };
      cover.mockResolvedValue(found);
      await service.create(BOSS, dto);
      expect(cover).toHaveBeenCalledWith(tx, AGENCY, BOSS.id, null);
      expect(tx.clientInquiry.create.mock.calls[0]![0].data.assigneeId).toBe(
        id(71),
      );
      expect(tx.clientProspect.create.mock.calls[0]![0].data.ownerId).toBe(
        id(71),
      );
      expect(routedMove).toHaveBeenCalledWith(tx, found, {
        prospectId: id(600),
        inquiryId: id(500),
      });
      expect(notifications.mock.calls[0]![1][0]!.userId).toBe(id(71));
    });

    it('records no routed move without a cover', async () => {
      await service.create(BOSS, dto);
      expect(routedMove).not.toHaveBeenCalled();
    });

    it('does not notify the creator who is the assignee', async () => {
      routeFindUnique.mockResolvedValue({ assigneeId: RECRUITER.id });
      await service.create(RECRUITER, dto);
      expect(notifications).not.toHaveBeenCalled();
    });

    it('notifies the creator who is the assignee when notifySelf is set', async () => {
      routeFindUnique.mockResolvedValue({ assigneeId: RECRUITER.id });
      await service.create(RECRUITER, dto, true);
      expect(notifications).toHaveBeenCalledTimes(1);
      expect(notifications.mock.calls[0]![1]).toEqual([
        {
          userId: RECRUITER.id,
          kind: 'CLIENT_INQUIRY_ROUTED',
          message: expect.stringContaining('A client inquiry from Deepa'),
        },
      ]);
    });

    it('notifies another assignee inside the same transaction', async () => {
      routeFindUnique.mockResolvedValue({ assigneeId: MANAGER.id });
      await service.create(RECRUITER, dto);
      expect(notifications).toHaveBeenCalledTimes(1);
      expect(notifications.mock.calls[0]![0]).toBe(tx);
      expect(notifications.mock.calls[0]![1][0]!.userId).toBe(MANAGER.id);
    });

    it('returns the saved inquiry as a response', async () => {
      const res = await service.create(BOSS, dto);
      expect(res.id).toBe(id(500));
      expect(res.prospectId).toBe(id(600));
    });
  });

  describe('assigneeFor (through create)', () => {
    const dto = (clientId: string | null) =>
      ({
        source: 'WEBSITE',
        name: 'Deepa',
        email: 'd@example.com',
        message: 'Hi',
        ...(clientId ? { clientId } : {}),
      }) as never;
    const assignee = () =>
      tx.clientInquiry.create.mock.calls[0]![0].data.assigneeId;

    it('prefers the client rule over the manager and the source rule', async () => {
      clientFindFirstOrThrow.mockResolvedValue({
        managerId: id(31),
        inquiryRoute: { assigneeId: id(30) },
      });
      routeFindUnique.mockResolvedValue({ assigneeId: id(32) });
      await service.create(BOSS, dto(id(10)));
      expect(assignee()).toBe(id(30));
    });

    it('falls to the client manager when the client rule person is inactive', async () => {
      clientFindFirstOrThrow.mockResolvedValue({
        managerId: id(31),
        inquiryRoute: { assigneeId: id(30) },
      });
      userFindFirst.mockImplementation(({ where }) =>
        Promise.resolve(where.id === id(30) ? null : { id: where.id }),
      );
      await service.create(BOSS, dto(id(10)));
      expect(assignee()).toBe(id(31));
      expect(userFindFirst.mock.calls.map((c) => c[0].where.id)).toEqual([
        id(30),
        id(31),
      ]);
    });

    it('falls to the source rule when both client people are inactive', async () => {
      clientFindFirstOrThrow.mockResolvedValue({
        managerId: id(31),
        inquiryRoute: { assigneeId: id(30) },
      });
      routeFindUnique.mockResolvedValue({ assigneeId: id(32) });
      userFindFirst.mockImplementation(({ where }) =>
        Promise.resolve(where.id === id(32) ? { id: id(32) } : null),
      );
      await service.create(BOSS, dto(id(10)));
      expect(assignee()).toBe(id(32));
      expect(routeFindUnique).toHaveBeenCalledWith({
        where: { agencyId_source: { agencyId: AGENCY, source: 'WEBSITE' } },
        select: { assigneeId: true },
      });
    });

    it('checks the active employee in the caller agency and not archived', async () => {
      routeFindUnique.mockResolvedValue({ assigneeId: id(32) });
      await service.create(BOSS, dto(null));
      expect(userFindFirst.mock.calls[0]![0].where).toEqual({
        id: id(32),
        agencyId: AGENCY,
        archivedAt: null,
      });
    });

    it('falls to the caller when the caller is the Owner and the rule person is inactive', async () => {
      routeFindUnique.mockResolvedValue({ assigneeId: id(32) });
      userFindFirst.mockResolvedValue(null);
      await service.create(BOSS, dto(null));
      expect(assignee()).toBe(BOSS.id);
      expect(userFindFirst).toHaveBeenCalledTimes(1);
    });

    it('falls to the oldest active Owner of the agency for a non-Owner caller', async () => {
      userFindFirst.mockResolvedValue({ id: id(1) });
      await service.create(RECRUITER, dto(null));
      expect(userFindFirst).toHaveBeenCalledWith({
        where: { agencyId: AGENCY, role: 'BOSS', archivedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      expect(assignee()).toBe(id(1));
    });

    it('is a 404 when the agency has no active Owner', async () => {
      userFindFirst.mockResolvedValue(null);
      const err = await service.create(RECRUITER, dto(null)).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toBe('No active Owner was found.');
      expect(transaction).not.toHaveBeenCalled();
    });
  });

  describe('public page', () => {
    it('reports no link when no hash is stored', async () => {
      const res = await service.publicPage(MANAGER);
      expect(res).toEqual({ enabled: true, hasLink: false });
      expect(settingsGet).toHaveBeenCalledWith(
        'clients.publicInquiries',
        AGENCY,
      );
      expect(agencyFindUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: AGENCY },
        select: { clientInquiryTokenHash: true },
      });
    });

    it('reports a link and a disabled form', async () => {
      agencyFindUniqueOrThrow.mockResolvedValue({
        clientInquiryTokenHash: 'abc',
      });
      settingsGet.mockResolvedValue(false);
      expect(await service.publicPage(BOSS)).toEqual({
        enabled: false,
        hasLink: true,
      });
    });

    it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      'refuses the form link to a %s with 403',
      async (role) => {
        const err = await service
          .makePublicPageLink(as(role, 5))
          .catch((e) => e);
        expect(err).toBeInstanceOf(ForbiddenException);
        expect(err.message).toBe('Only the Owner can make the form link.');
        expect(agencyUpdate).not.toHaveBeenCalled();
      },
    );

    it('lets the Owner rotate the link and stores only the hash', async () => {
      const res = await service.makePublicPageLink(BOSS);
      const stored = agencyUpdate.mock.calls[0]![0];
      expect(stored.where).toEqual({ id: AGENCY });
      expect(stored.data.clientInquiryTokenHash).toBe(
        hashOnboardingToken(res.token),
      );
      expect(stored.data.clientInquiryTokenHash).not.toBe(res.token);
      expect(res.path).toBe(`${CLIENT_INQUIRY_PUBLIC_PATH}/${res.token}`);
      expect(res).toMatchObject({ enabled: true, hasLink: false });
    });
  });

  describe('public form', () => {
    const TOKEN = 'A'.repeat(43);
    const NOW = new Date('2026-12-06T10:00:00Z');
    const agency = (users: unknown[] = [{ id: id(1) }]) => ({
      id: AGENCY,
      name: 'Deepa Staffing',
      users,
    });
    const stamp = (ageMs: number) =>
      inquiryFormStamp(
        SECRET,
        hashOnboardingToken(TOKEN),
        NOW.getTime() - ageMs,
      );
    const body = (over: Record<string, unknown> = {}) =>
      ({
        name: 'Deepa',
        email: 'd@example.com',
        message: 'Hi',
        formStamp: stamp(10_000),
        ...over,
      }) as never;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
      agencyFindFirst.mockResolvedValue(agency());
    });
    afterEach(() => vi.useRealTimers());

    describe('openForm (via publicForm)', () => {
      it('looks the agency up by token hash, not archived, with the oldest active Owner', async () => {
        await service.publicForm(TOKEN);
        expect(agencyFindFirst).toHaveBeenCalledWith({
          where: {
            clientInquiryTokenHash: hashOnboardingToken(TOKEN),
            archivedAt: null,
          },
          select: {
            id: true,
            name: true,
            users: {
              where: { role: 'BOSS', archivedAt: null },
              orderBy: { createdAt: 'asc' },
              take: 1,
              select: { id: true },
            },
          },
        });
      });

      it('answers with the agency name and a stamp that checks out', async () => {
        const res = await service.publicForm(TOKEN);
        expect(res.agencyName).toBe('Deepa Staffing');
        expect(res.formStamp).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/);
        expect(res.formStamp.startsWith(`${NOW.getTime()}.`)).toBe(true);
      });

      it.each([
        [
          'an unknown or archived agency',
          () => agencyFindFirst.mockResolvedValue(null),
        ],
        [
          'an agency without an active Owner',
          () => agencyFindFirst.mockResolvedValue(agency([])),
        ],
        [
          'a form that is turned off',
          () => settingsGet.mockResolvedValue(false),
        ],
      ])('is the one 404 for %s', async (_name, arrange) => {
        arrange();
        const err = await service.publicForm(TOKEN).catch((e) => e);
        expect(err).toBeInstanceOf(NotFoundException);
        expect(err.message).toBe(LINK_NOT_AVAILABLE);
      });

      it('reads the setting for the found agency', async () => {
        await service.publicForm(TOKEN);
        expect(settingsGet).toHaveBeenCalledWith(
          'clients.publicInquiries',
          AGENCY,
        );
      });
    });

    describe('submitPublic', () => {
      it('stores a Website inquiry as the Owner stand-in and notifies them', async () => {
        const res = await service.submitPublic(TOKEN, body());
        expect(tx.clientInquiry.create.mock.calls[0]![0].data).toMatchObject({
          source: 'WEBSITE',
          clientId: null,
          agencyId: AGENCY,
          assigneeId: id(1),
          name: 'Deepa',
        });
        expect(
          tx.clientInquiry.create.mock.calls[0]![0].data,
        ).not.toHaveProperty('formStamp');
        expect(
          tx.clientInquiry.create.mock.calls[0]![0].data,
        ).not.toHaveProperty('website');
        expect(
          tx.clientProspectChange.create.mock.calls[0]![0].data.changedById,
        ).toBe(id(1));
        // notifySelf: the Owner stand-in still gets the bell notice.
        expect(notifications).toHaveBeenCalledTimes(1);
        expect(res.receivedAt).toBe('2026-12-01T00:00:00.000Z');
      });

      it('accepts a mobile number alone and an email alone', async () => {
        await service.submitPublic(
          TOKEN,
          body({ email: undefined, phone: '9876543210' }),
        );
        await service.submitPublic(TOKEN, body());
        expect(tx.clientInquiry.create).toHaveBeenCalledTimes(2);
      });

      it('is a 400 without an email or a phone, writing nothing', async () => {
        const err = await service
          .submitPublic(TOKEN, body({ email: undefined, phone: undefined }))
          .catch((e) => e);
        expect(err).toBeInstanceOf(BadRequestException);
        expect(err.message).toBe(
          'Enter an email or a mobile number so we can reply.',
        );
        expect(transaction).not.toHaveBeenCalled();
      });

      it('answers a filled honeypot with a receipt and stores nothing', async () => {
        const res = await service.submitPublic(
          TOKEN,
          body({ website: 'bot', formStamp: 'garbage' }),
        );
        expect(res).toEqual({ receivedAt: NOW.toISOString() });
        expect(transaction).not.toHaveBeenCalled();
        expect(tx.clientInquiry.create).not.toHaveBeenCalled();
      });

      it('still gives the 404 for an unknown token on the honeypot path', async () => {
        agencyFindFirst.mockResolvedValue(null);
        await expect(
          service.submitPublic(TOKEN, body({ website: 'bot' })),
        ).rejects.toBeInstanceOf(NotFoundException);
      });

      it('is a 400 for a form sent too fast', async () => {
        const err = await service
          .submitPublic(TOKEN, body({ formStamp: stamp(1_000) }))
          .catch((e) => e);
        expect(err).toBeInstanceOf(BadRequestException);
        expect(err.message).toBe(INQUIRY_TOO_FAST);
        expect(transaction).not.toHaveBeenCalled();
      });

      it('is a 400 asking to reload for a stale or forged stamp', async () => {
        for (const formStamp of [stamp(25 * 60 * 60 * 1000), 'not-a-stamp']) {
          const err = await service
            .submitPublic(TOKEN, body({ formStamp }))
            .catch((e) => e);
          expect(err).toBeInstanceOf(BadRequestException);
          expect(err.message).toBe(INQUIRY_STAMP_STALE);
        }
        expect(transaction).not.toHaveBeenCalled();
      });

      it('refuses a stamp made for another agency form', async () => {
        const other = inquiryFormStamp(
          SECRET,
          hashOnboardingToken('B'.repeat(43)),
          NOW.getTime() - 10_000,
        );
        await expect(
          service.submitPublic(TOKEN, body({ formStamp: other })),
        ).rejects.toThrow(INQUIRY_STAMP_STALE);
      });

      it('is a 404 for an unknown token before anything else', async () => {
        agencyFindFirst.mockResolvedValue(null);
        await expect(
          service.submitPublic(TOKEN, body()),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(transaction).not.toHaveBeenCalled();
      });
    });
  });

  describe('routes', () => {
    it('gives one row per source with null for sources without a rule', async () => {
      routeFindMany.mockResolvedValue([
        { source: 'WEBSITE', assignee: person },
      ]);
      const res = await service.routes(MANAGER);
      expect(routeFindMany.mock.calls[0]![0].where).toEqual({
        agencyId: AGENCY,
        source: { not: null },
      });
      expect(res.items).toHaveLength(INQUIRY_SOURCES.length);
      expect(res.items.map((r) => r.source)).toEqual([...INQUIRY_SOURCES]);
      expect(res.items.find((r) => r.source === 'WEBSITE')!.assignee).toEqual(
        person,
      );
      expect(
        res.items
          .filter((r) => r.source !== 'WEBSITE')
          .every((r) => r.assignee === null),
      ).toBe(true);
    });
  });

  describe('setRoute', () => {
    it('is a 400 for an inactive or foreign assignee, with no transaction', async () => {
      userFindFirst.mockResolvedValue(null);
      const err = await service
        .setRoute(MANAGER, 'WEBSITE', id(40))
        .catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toBe(
        'Choose an active employee to handle these inquiries.',
      );
      expect(userFindFirst.mock.calls[0]![0].where).toEqual({
        id: id(40),
        agencyId: AGENCY,
        archivedAt: null,
      });
      expect(transaction).not.toHaveBeenCalled();
    });

    it('upserts by agency and source, audits the change and notifies the new handler', async () => {
      tx.clientInquiryRoute.findUnique.mockResolvedValue({
        assigneeId: id(41),
      });
      await service.setRoute(BOSS, 'WEBSITE', id(42));
      const key = { agencyId_source: { agencyId: AGENCY, source: 'WEBSITE' } };
      expect(tx.clientInquiryRoute.upsert).toHaveBeenCalledWith({
        where: key,
        create: { agencyId: AGENCY, source: 'WEBSITE', assigneeId: id(42) },
        update: { assigneeId: id(42) },
      });
      expect(tx.clientInquiryRouteChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: AGENCY,
          source: 'WEBSITE',
          fromAssigneeId: id(41),
          toAssigneeId: id(42),
          changedById: BOSS.id,
        },
      });
      expect(notifications).toHaveBeenCalledWith(tx, [
        {
          userId: id(42),
          kind: 'CLIENT_INQUIRY_ROUTED',
          message: routeRuleMessage({ source: 'WEBSITE' }),
        },
      ]);
    });

    it('writes a null from on the first rule', async () => {
      await service.setRoute(BOSS, 'WEBSITE', id(42));
      expect(
        tx.clientInquiryRouteChange.create.mock.calls[0]![0].data
          .fromAssigneeId,
      ).toBeNull();
    });

    it('writes no audit row and no notice when the same person is set again', async () => {
      tx.clientInquiryRoute.findUnique.mockResolvedValue({
        assigneeId: id(42),
      });
      await service.setRoute(BOSS, 'WEBSITE', id(42));
      expect(tx.clientInquiryRouteChange.create).not.toHaveBeenCalled();
      expect(notifications).not.toHaveBeenCalled();
    });

    it('does not notify the caller who names themselves', async () => {
      await service.setRoute(BOSS, 'WEBSITE', BOSS.id);
      expect(tx.clientInquiryRouteChange.create).toHaveBeenCalledTimes(1);
      expect(notifications).not.toHaveBeenCalled();
    });

    it('returns the routes list', async () => {
      const res = await service.setRoute(BOSS, 'WEBSITE', id(42));
      expect(res.items).toHaveLength(INQUIRY_SOURCES.length);
    });
  });

  describe('clientRoutes', () => {
    it('lists only in-scope, non-archived clients of the agency, paginated', async () => {
      routeFindMany.mockResolvedValue([
        { client: { id: id(10), name: 'Acme' }, assignee: person },
      ]);
      routeCount.mockResolvedValue(11);
      const res = await service.clientRoutes(TL, { page: 2, pageSize: 5 });
      const args = routeFindMany.mock.calls[0]![0];
      expect(args.where).toEqual({
        agencyId: AGENCY,
        client: { AND: [clientScope(TL), { archivedAt: null }] },
      });
      expect(args).toMatchObject({ skip: 5, take: 5 });
      expect(routeCount).toHaveBeenCalledWith({ where: args.where });
      expect(res).toEqual({
        items: [{ client: { id: id(10), name: 'Acme' }, assignee: person }],
        total: 11,
        page: 2,
        pageSize: 5,
      });
    });

    it('drops a row that has no client but keeps the database total', async () => {
      routeFindMany.mockResolvedValue([
        { client: null, assignee: person },
        { client: { id: id(10), name: 'Acme' }, assignee: person },
      ]);
      routeCount.mockResolvedValue(2);
      const res = await service.clientRoutes(BOSS, { page: 1, pageSize: 20 });
      expect(res.items).toHaveLength(1);
      expect(res.total).toBe(2);
    });
  });

  describe('setClientRoute', () => {
    it('is a 404 for a client outside scope, before the assignee check', async () => {
      clientFindFirst.mockResolvedValue(null);
      const err = await service
        .setClientRoute(MANAGER, id(10), id(42))
        .catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toBe('This client was not found.');
      expect(userFindFirst).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
    });

    it('is a 400 for an inactive assignee and writes nothing', async () => {
      userFindFirst.mockResolvedValue(null);
      await expect(
        service.setClientRoute(MANAGER, id(10), id(42)),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.clientInquiryRoute.upsert).not.toHaveBeenCalled();
    });

    it('upserts by client, audits, notifies with the client name and returns page 1', async () => {
      routeFindMany.mockResolvedValue([]);
      await service.setClientRoute(MANAGER, id(10), id(42));
      expect(tx.clientInquiryRoute.upsert).toHaveBeenCalledWith({
        where: { clientId: id(10) },
        create: { agencyId: AGENCY, clientId: id(10), assigneeId: id(42) },
        update: { assigneeId: id(42) },
      });
      expect(tx.clientInquiryRouteChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: AGENCY,
          clientId: id(10),
          fromAssigneeId: null,
          toAssigneeId: id(42),
          changedById: MANAGER.id,
        },
      });
      expect(notifications.mock.calls[0]![1][0]!.message).toBe(
        'You now handle client inquiries about Acme.',
      );
      expect(routeFindMany.mock.calls[0]![0]).toMatchObject({
        skip: 0,
        take: 20,
      });
    });

    it('writes nothing extra when the same person is set again', async () => {
      tx.clientInquiryRoute.findUnique.mockResolvedValue({
        assigneeId: id(42),
      });
      await service.setClientRoute(MANAGER, id(10), id(42));
      expect(tx.clientInquiryRouteChange.create).not.toHaveBeenCalled();
      expect(notifications).not.toHaveBeenCalled();
    });
  });

  describe('clearClientRoute', () => {
    it('is a 404 for a client outside scope', async () => {
      clientFindFirst.mockResolvedValue(null);
      await expect(
        service.clearClientRoute(MANAGER, id(10)),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('is a silent no-op when there is no rule', async () => {
      const res = await service.clearClientRoute(MANAGER, id(10));
      expect(tx.clientInquiryRoute.deleteMany).not.toHaveBeenCalled();
      expect(tx.clientInquiryRouteChange.create).not.toHaveBeenCalled();
      expect(res).toMatchObject({ page: 1, pageSize: 20 });
    });

    it('deletes the rule and audits who it went to', async () => {
      tx.clientInquiryRoute.findUnique.mockResolvedValue({
        id: id(50),
        assigneeId: id(41),
      });
      await service.clearClientRoute(MANAGER, id(10));
      expect(tx.clientInquiryRoute.deleteMany).toHaveBeenCalledWith({
        where: { id: id(50) },
      });
      expect(tx.clientInquiryRouteChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: AGENCY,
          clientId: id(10),
          fromAssigneeId: id(41),
          toAssigneeId: null,
          changedById: MANAGER.id,
        },
      });
    });

    it('writes no audit row when a concurrent clear removed it first', async () => {
      tx.clientInquiryRoute.findUnique.mockResolvedValue({
        id: id(50),
        assigneeId: id(41),
      });
      tx.clientInquiryRoute.deleteMany.mockResolvedValue({ count: 0 });
      await service.clearClientRoute(MANAGER, id(10));
      expect(tx.clientInquiryRouteChange.create).not.toHaveBeenCalled();
    });
  });
});
