import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { UploadedResume } from '../candidates/resume-file.js';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { clientAgreementScope } from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { renewalOpenWhere } from './agreement-expiry.js';
import type { ClientAgreementsService } from './client-agreements.service.js';
import { ClientAgreementRenewalsService } from './client-agreement-renewals.service.js';
import type {
  ListAgreementRenewalsQuery,
  MarkAgreementRenewalDto,
  RenewClientAgreementDto,
} from './dto/agreement-renewal.dto.js';

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const AGREEMENT = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const as = (role: Role) => ({
  id: ME,
  role,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
});
const RESPONSE = { id: AGREEMENT, title: 'MSA' };
const FILE: UploadedResume = {
  originalname: 'msa.pdf',
  size: 10,
  buffer: Buffer.from('%PDF-1.4'),
};

type Before = {
  status: 'ACTIVE' | 'TERMINATED';
  expiresOn: Date | null;
  effectiveOn: Date;
  renewalStatus: 'RENEWED' | 'LAPSED' | 'NOT_RENEWING' | null;
};
const before = (over: Partial<Before> = {}): Before => ({
  status: 'ACTIVE',
  expiresOn: toDbDate('2027-03-31'),
  effectiveOn: toDbDate('2026-04-01'),
  renewalStatus: null,
  ...over,
});

function setup(opts: { windowDays?: number; version?: number } = {}) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    $transaction: vi.fn(),
    clientAgreement: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    clientAgreementRenewalChange: {
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    client: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
    },
    clientChange: { create: vi.fn().mockResolvedValue({}) },
  };
  db.$transaction.mockImplementation((arg: unknown) =>
    Array.isArray(arg)
      ? Promise.all(arg)
      : (arg as (tx: unknown) => unknown)(db),
  );
  const agreements = {
    addVersion: vi.fn(
      (
        _caller: unknown,
        _clientId: string,
        _id: string,
        _file: unknown,
        cb: (tx: unknown, added: unknown) => Promise<unknown>,
      ) => cb(db, { version: opts.version ?? 3, before: currentBefore.value }),
    ),
    respondTo: vi.fn().mockResolvedValue(RESPONSE),
    toResponse: vi.fn(() => ({ id: 'row' })),
  };
  const settings = { get: vi.fn().mockResolvedValue(opts.windowDays ?? 30) };
  const service = new ClientAgreementRenewalsService(
    db as unknown as PrismaService,
    agreements as unknown as ClientAgreementsService,
    settings as unknown as AppSettingsService,
  );
  return { db, agreements, settings, service };
}

/** The agreement as it stood before the renewal; set per test before `renew` runs. */
const currentBefore: { value: Before } = { value: before() };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 10:00 on 6 Dec 2026 in India.
  vi.setSystemTime(new Date('2026-12-06T04:30:00Z'));
  currentBefore.value = before();
});
afterEach(() => {
  vi.useRealTimers();
});

const query = (over: Partial<ListAgreementRenewalsQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as ListAgreementRenewalsQuery;

describe('ClientAgreementRenewalsService.list', () => {
  it('lists the open worklist in the agency window under the caller scope', async () => {
    const { db, service, settings } = setup({ windowDays: 45 });
    const caller = as('MANAGER');
    db.clientAgreement.count.mockResolvedValue(7);
    const page = await service.list(caller, query());
    expect(settings.get).toHaveBeenCalledWith(
      'clients.contractAlertDays',
      BOOTSTRAP_AGENCY_ID,
    );
    const where = {
      AND: [clientAgreementScope(caller), renewalOpenWhere('2026-12-06', 45)],
    };
    expect(db.clientAgreement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, take: 20 }),
    );
    expect(db.clientAgreement.count).toHaveBeenCalledWith({ where });
    expect(page).toEqual({
      items: [],
      total: 7,
      page: 1,
      pageSize: 20,
      withinDays: 45,
    });
  });

  it.each(['LAPSED', 'RENEWED', 'NOT_RENEWING'] as const)(
    'filters the %s view by status and not archived, without the open rule',
    async (view) => {
      const { db, service } = setup();
      const caller = as('BOSS');
      await service.list(caller, query({ view }));
      expect(db.clientAgreement.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              clientAgreementScope(caller),
              { archivedAt: null, renewalStatus: view },
            ],
          },
        }),
      );
    },
  );

  it('adds the client and search filters, matching title or client name', async () => {
    const { db, service } = setup();
    const caller = as('BOSS');
    await service.list(caller, query({ clientId: CLIENT, q: 'deepa' }));
    expect(db.clientAgreement.count).toHaveBeenCalledWith({
      where: {
        AND: [
          clientAgreementScope(caller),
          renewalOpenWhere('2026-12-06', 30),
          { clientId: CLIENT },
          {
            OR: [
              { title: { contains: 'deepa', mode: 'insensitive' } },
              {
                client: { name: { contains: 'deepa', mode: 'insensitive' } },
              },
            ],
          },
        ],
      },
    });
  });

  it('adds no client or search clause for an empty search', async () => {
    const { db, service } = setup();
    const caller = as('BOSS');
    await service.list(caller, query({ q: '' }));
    expect(db.clientAgreement.count).toHaveBeenCalledWith({
      where: {
        AND: [clientAgreementScope(caller), renewalOpenWhere('2026-12-06', 30)],
      },
    });
  });

  it('pages past the end to an empty page that keeps the total', async () => {
    const { db, service } = setup();
    db.clientAgreement.count.mockResolvedValue(2);
    const page = await service.list(
      as('BOSS'),
      query({ page: 4, pageSize: 10 }),
    );
    expect(page).toMatchObject({ items: [], total: 2, page: 4, pageSize: 10 });
  });

  it.each([
    ['BOSS', true],
    ['MANAGER', true],
    ['ACCOUNTS', true],
    ['TL', false],
    ['RECRUITER', false],
  ] as const)(
    'passes the fee visibility of %s (%s) to the response',
    async (role, sees) => {
      const { db, service, agreements } = setup();
      db.clientAgreement.count.mockResolvedValue(1);
      db.clientAgreement.findMany.mockResolvedValue([
        {
          id: 'a1',
          title: 'MSA',
          expiresOn: toDbDate('2026-12-10'),
          client: { id: CLIENT, code: 1, name: 'Acme' },
        },
      ]);
      const page = await service.list(as(role), query());
      expect(agreements.toResponse).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'a1' }),
        '2026-12-06',
        30,
        sees,
      );
      expect(page.items).toEqual([
        {
          client: { id: CLIENT, code: 1, name: 'Acme' },
          endsOn: '2026-12-10',
          daysLeft: 4,
          agreement: { id: 'row' },
        },
      ]);
    },
  );

  it('lists a client whose own contract date ends, with no agreement (T-2507)', async () => {
    const { db, service } = setup();
    db.client.count.mockResolvedValue(1);
    db.client.findMany.mockResolvedValue([
      {
        id: CLIENT,
        code: 1,
        name: 'Deepa Textiles',
        contractEndsOn: toDbDate('2026-12-08'),
      },
    ]);
    const page = await service.list(as('BOSS'), query());
    expect(page.total).toBe(1);
    expect(page.items).toEqual([
      {
        client: { id: CLIENT, code: 1, name: 'Deepa Textiles' },
        endsOn: '2026-12-08',
        daysLeft: 2,
        agreement: null,
      },
    ]);
  });

  it('answers a decided agreement with no expiry with no day', async () => {
    const { db, service } = setup();
    db.clientAgreement.count.mockResolvedValue(1);
    db.clientAgreement.findMany.mockResolvedValue([
      {
        id: 'a1',
        title: 'MSA',
        expiresOn: null,
        client: { id: CLIENT, code: 1, name: 'Deepa Textiles' },
      },
    ]);
    const page = await service.list(as('BOSS'), query({ view: 'RENEWED' }));
    expect(page.items[0]).toMatchObject({ endsOn: null, daysLeft: null });
    expect(db.client.count).not.toHaveBeenCalled();
  });

  it('uses the India day, not the UTC day, for today', async () => {
    const { db, service, agreements } = setup();
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
    await service.list(as('BOSS'), query());
    expect(db.clientAgreement.count).toHaveBeenCalledWith({
      where: {
        AND: [
          clientAgreementScope(as('BOSS')),
          renewalOpenWhere('2026-12-06', 30),
        ],
      },
    });
    expect(agreements.toResponse).not.toHaveBeenCalled();
    vi.setSystemTime(new Date('2026-12-06T18:29:59Z'));
    await service.list(as('BOSS'), query());
    expect(db.clientAgreement.count).toHaveBeenLastCalledWith({
      where: {
        AND: [
          clientAgreementScope(as('BOSS')),
          renewalOpenWhere('2026-12-06', 30),
        ],
      },
    });
    vi.setSystemTime(new Date('2026-12-06T18:30:00Z'));
    await service.list(as('BOSS'), query());
    expect(db.clientAgreement.count).toHaveBeenLastCalledWith({
      where: {
        AND: [
          clientAgreementScope(as('BOSS')),
          renewalOpenWhere('2026-12-07', 30),
        ],
      },
    });
  });
});

const renewDto = (over: Partial<RenewClientAgreementDto> = {}) =>
  ({ expiresOn: '2028-03-31', ...over }) as RenewClientAgreementDto;

describe('ClientAgreementRenewalsService.renew', () => {
  it('adds the version through addVersion and answers with the agreement', async () => {
    const { service, agreements } = setup();
    const caller = as('MANAGER');
    await expect(
      service.renew(caller, CLIENT, AGREEMENT, FILE, renewDto()),
    ).resolves.toBe(RESPONSE);
    expect(agreements.addVersion).toHaveBeenCalledWith(
      caller,
      CLIENT,
      AGREEMENT,
      FILE,
      expect.any(Function),
    );
    expect(agreements.respondTo).toHaveBeenCalledWith(
      caller,
      CLIENT,
      AGREEMENT,
    );
  });

  it('refuses a terminated agreement with 409 and writes nothing', async () => {
    const { db, service, agreements } = setup();
    currentBefore.value = before({ status: 'TERMINATED' });
    await expect(
      service.renew(as('BOSS'), CLIENT, AGREEMENT, FILE, renewDto()),
    ).rejects.toThrow(
      new ConflictException('A terminated agreement cannot be renewed.'),
    );
    expect(db.clientAgreement.update).not.toHaveBeenCalled();
    expect(db.clientAgreementRenewalChange.create).not.toHaveBeenCalled();
    expect(agreements.respondTo).not.toHaveBeenCalled();
  });

  it('refuses a new expiry equal to the current one, accepts the day after', async () => {
    const { db, service } = setup();
    const err = new BadRequestException(
      'The new expiry date must be after the current expiry date.',
    );
    await expect(
      service.renew(
        as('BOSS'),
        CLIENT,
        AGREEMENT,
        FILE,
        renewDto({ expiresOn: '2027-03-31' }),
      ),
    ).rejects.toThrow(err);
    await expect(
      service.renew(
        as('BOSS'),
        CLIENT,
        AGREEMENT,
        FILE,
        renewDto({ expiresOn: '2027-03-30' }),
      ),
    ).rejects.toThrow(err);
    expect(db.clientAgreement.update).not.toHaveBeenCalled();
    await service.renew(
      as('BOSS'),
      CLIENT,
      AGREEMENT,
      FILE,
      renewDto({ expiresOn: '2027-04-01' }),
    );
    expect(db.clientAgreement.update).toHaveBeenCalledWith({
      where: { id: AGREEMENT },
      data: expect.objectContaining({ expiresOn: toDbDate('2027-04-01') }),
    });
  });

  it('skips the expiry-order check when the agreement has no expiry date', async () => {
    const { db, service } = setup();
    currentBefore.value = before({ expiresOn: null });
    await service.renew(
      as('BOSS'),
      CLIENT,
      AGREEMENT,
      FILE,
      renewDto({ expiresOn: '2028-01-01' }),
    );
    expect(db.clientAgreement.update).toHaveBeenCalledWith({
      where: { id: AGREEMENT },
      data: {
        effectiveOn: toDbDate('2026-04-01'),
        expiresOn: toDbDate('2028-01-01'),
        renewalStatus: 'RENEWED',
      },
    });
    expect(db.clientAgreementRenewalChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        previousExpiresOn: null,
        newExpiresOn: toDbDate('2028-01-01'),
      }),
    });
  });

  it('keeps the current effective date when none is sent', async () => {
    const { db, service } = setup();
    await service.renew(as('BOSS'), CLIENT, AGREEMENT, FILE, renewDto());
    expect(db.clientAgreement.update).toHaveBeenCalledWith({
      where: { id: AGREEMENT },
      data: expect.objectContaining({ effectiveOn: toDbDate('2026-04-01') }),
    });
    expect(db.clientAgreementRenewalChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        previousEffectiveOn: toDbDate('2026-04-01'),
        newEffectiveOn: toDbDate('2026-04-01'),
      }),
    });
  });

  it('refuses an expiry before the new effective date, allows the same day', async () => {
    const { db, service } = setup();
    await expect(
      service.renew(
        as('BOSS'),
        CLIENT,
        AGREEMENT,
        FILE,
        renewDto({ effectiveOn: '2028-06-01', expiresOn: '2028-05-31' }),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'The expiry date cannot be before the effective date.',
      ),
    );
    expect(db.clientAgreement.update).not.toHaveBeenCalled();
    await service.renew(
      as('BOSS'),
      CLIENT,
      AGREEMENT,
      FILE,
      renewDto({ effectiveOn: '2028-06-01', expiresOn: '2028-06-01' }),
    );
    expect(db.clientAgreement.update).toHaveBeenCalledWith({
      where: { id: AGREEMENT },
      data: {
        effectiveOn: toDbDate('2028-06-01'),
        expiresOn: toDbDate('2028-06-01'),
        renewalStatus: 'RENEWED',
      },
    });
  });

  it('writes the audit row with the version, both dates and the caller', async () => {
    const { db, service } = setup({ version: 3 });
    currentBefore.value = before({ renewalStatus: 'LAPSED' });
    await service.renew(
      as('MANAGER'),
      CLIENT,
      AGREEMENT,
      FILE,
      renewDto({ expiresOn: '2028-03-31' }),
    );
    expect(db.clientAgreementRenewalChange.create).toHaveBeenCalledWith({
      data: {
        agreementId: AGREEMENT,
        fromStatus: 'LAPSED',
        toStatus: 'RENEWED',
        previousExpiresOn: toDbDate('2027-03-31'),
        newExpiresOn: toDbDate('2028-03-31'),
        previousEffectiveOn: toDbDate('2026-04-01'),
        newEffectiveOn: toDbDate('2026-04-01'),
        versionNumber: 3,
        note: null,
        changedById: ME,
      },
    });
    await service.renew(
      as('MANAGER'),
      CLIENT,
      AGREEMENT,
      FILE,
      renewDto({ note: 'Signed for a year' }),
    );
    expect(db.clientAgreementRenewalChange.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ note: 'Signed for a year' }),
    });
  });

  it('leaves the client untouched unless asked', async () => {
    const { db, service } = setup();
    await service.renew(as('BOSS'), CLIENT, AGREEMENT, FILE, renewDto());
    expect(db.client.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(db.client.update).not.toHaveBeenCalled();
  });

  describe('alsoMoveClientContractEnd', () => {
    const client = (over: Record<string, unknown> = {}) => ({
      managerId: 'm1',
      status: 'ACTIVE',
      contractStartsOn: toDbDate('2026-04-01'),
      contractEndsOn: toDbDate('2027-03-31'),
      ...over,
    });

    it('moves the client end date and writes a client change row', async () => {
      const { db, service } = setup();
      db.client.findUniqueOrThrow.mockResolvedValue(client());
      await service.renew(
        as('BOSS'),
        CLIENT,
        AGREEMENT,
        FILE,
        renewDto({ alsoMoveClientContractEnd: true }),
      );
      expect(db.client.update).toHaveBeenCalledWith({
        where: { id: CLIENT },
        data: { contractEndsOn: toDbDate('2028-03-31') },
      });
      expect(db.clientChange.create).toHaveBeenCalledWith({
        data: {
          clientId: CLIENT,
          fromManagerId: 'm1',
          toManagerId: 'm1',
          fromStatus: 'ACTIVE',
          toStatus: 'ACTIVE',
          fromContractStartsOn: toDbDate('2026-04-01'),
          toContractStartsOn: toDbDate('2026-04-01'),
          fromContractEndsOn: toDbDate('2027-03-31'),
          toContractEndsOn: toDbDate('2028-03-31'),
          changedById: ME,
        },
      });
    });

    it('writes nothing when the client already ends that day', async () => {
      const { db, service } = setup();
      db.client.findUniqueOrThrow.mockResolvedValue(
        client({ contractEndsOn: toDbDate('2028-03-31') }),
      );
      await service.renew(
        as('BOSS'),
        CLIENT,
        AGREEMENT,
        FILE,
        renewDto({ alsoMoveClientContractEnd: true }),
      );
      expect(db.client.update).not.toHaveBeenCalled();
      expect(db.clientChange.create).not.toHaveBeenCalled();
    });

    it('moves a client with no end date and no start date', async () => {
      const { db, service } = setup();
      db.client.findUniqueOrThrow.mockResolvedValue(
        client({ contractStartsOn: null, contractEndsOn: null }),
      );
      await service.renew(
        as('BOSS'),
        CLIENT,
        AGREEMENT,
        FILE,
        renewDto({ alsoMoveClientContractEnd: true }),
      );
      expect(db.client.update).toHaveBeenCalledTimes(1);
      expect(db.clientChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromContractEndsOn: null,
          toContractEndsOn: toDbDate('2028-03-31'),
        }),
      });
    });

    it('refuses an end before the client contract start and writes no client row', async () => {
      const { db, service, agreements } = setup();
      db.client.findUniqueOrThrow.mockResolvedValue(
        client({ contractStartsOn: toDbDate('2028-05-01') }),
      );
      await expect(
        service.renew(
          as('BOSS'),
          CLIENT,
          AGREEMENT,
          FILE,
          renewDto({ alsoMoveClientContractEnd: true }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.client.update).not.toHaveBeenCalled();
      expect(db.clientChange.create).not.toHaveBeenCalled();
      expect(agreements.respondTo).not.toHaveBeenCalled();
    });
  });
});

const markDto = (over: Partial<MarkAgreementRenewalDto> = {}) =>
  ({
    status: 'NOT_RENEWING',
    note: 'Client is exiting',
    ...over,
  }) as MarkAgreementRenewalDto;

const current = (over: Record<string, unknown> = {}) => ({
  status: 'ACTIVE',
  expiresOn: toDbDate('2026-12-05'),
  renewalStatus: null,
  ...over,
});

describe('ClientAgreementRenewalsService.mark', () => {
  it('looks the agreement up under the lock, the client and the caller scope', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(current());
    const caller = as('MANAGER');
    await service.mark(caller, CLIENT, AGREEMENT, markDto());
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.clientAgreement.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: AGREEMENT, clientId: CLIENT, archivedAt: null },
          { client: { archivedAt: null } },
          clientAgreementScope(caller),
        ],
      },
      select: { status: true, expiresOn: true, renewalStatus: true },
    });
  });

  it('answers 404 for a missing, archived or out-of-scope agreement and writes nothing', async () => {
    const { db, service, agreements } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(
      service.mark(as('RECRUITER'), CLIENT, AGREEMENT, markDto()),
    ).rejects.toThrow(new NotFoundException('This agreement was not found.'));
    expect(db.clientAgreement.updateMany).not.toHaveBeenCalled();
    expect(db.clientAgreementRenewalChange.create).not.toHaveBeenCalled();
    expect(agreements.respondTo).not.toHaveBeenCalled();
  });

  it('refuses a terminated agreement with 409', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(
      current({ status: 'TERMINATED' }),
    );
    await expect(
      service.mark(as('BOSS'), CLIENT, AGREEMENT, markDto()),
    ).rejects.toThrow(
      new ConflictException(
        'A terminated agreement has nothing left to renew.',
      ),
    );
    expect(db.clientAgreement.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a status the agreement already has with 409', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(
      current({ renewalStatus: 'NOT_RENEWING' }),
    );
    await expect(
      service.mark(as('BOSS'), CLIENT, AGREEMENT, markDto()),
    ).rejects.toThrow(
      new ConflictException('The agreement is already marked so.'),
    );
    expect(db.clientAgreement.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['the day before expiry', '2026-12-07'],
    ['the expiry day itself', '2026-12-06'],
    ['an agreement with no expiry date', null],
  ])('refuses LAPSED on %s with 409', async (_name, day) => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(
      current({ expiresOn: day ? toDbDate(day) : null }),
    );
    await expect(
      service.mark(
        as('BOSS'),
        CLIENT,
        AGREEMENT,
        markDto({ status: 'LAPSED' }),
      ),
    ).rejects.toThrow(
      new ConflictException(
        'Only an agreement past its expiry date can be marked lapsed.',
      ),
    );
    expect(db.clientAgreement.updateMany).not.toHaveBeenCalled();
    expect(db.clientAgreementRenewalChange.create).not.toHaveBeenCalled();
  });

  it('marks LAPSED the day after expiry and writes the change row', async () => {
    const { db, service, agreements } = setup();
    const expiresOn = toDbDate('2026-12-05');
    db.clientAgreement.findFirst.mockResolvedValue(
      current({ expiresOn, renewalStatus: 'RENEWED' }),
    );
    await expect(
      service.mark(
        as('BOSS'),
        CLIENT,
        AGREEMENT,
        markDto({ status: 'LAPSED', note: 'Not signed in time' }),
      ),
    ).resolves.toBe(RESPONSE);
    expect(db.clientAgreement.updateMany).toHaveBeenCalledWith({
      where: { id: AGREEMENT, renewalStatus: 'RENEWED' },
      data: { renewalStatus: 'LAPSED' },
    });
    expect(db.clientAgreementRenewalChange.create).toHaveBeenCalledWith({
      data: {
        agreementId: AGREEMENT,
        fromStatus: 'RENEWED',
        toStatus: 'LAPSED',
        previousExpiresOn: expiresOn,
        note: 'Not signed in time',
        changedById: ME,
      },
    });
    expect(agreements.respondTo).toHaveBeenCalledWith(
      as('BOSS'),
      CLIENT,
      AGREEMENT,
    );
  });

  it('marks NOT_RENEWING with no expiry date, guarding the update on the status it read', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(
      current({ expiresOn: null }),
    );
    await service.mark(as('MANAGER'), CLIENT, AGREEMENT, markDto());
    expect(db.clientAgreement.updateMany).toHaveBeenCalledWith({
      where: { id: AGREEMENT, renewalStatus: null },
      data: { renewalStatus: 'NOT_RENEWING' },
    });
    expect(db.clientAgreementRenewalChange.create).toHaveBeenCalledWith({
      data: {
        agreementId: AGREEMENT,
        fromStatus: null,
        toStatus: 'NOT_RENEWING',
        previousExpiresOn: null,
        note: 'Client is exiting',
        changedById: ME,
      },
    });
  });

  it('answers 409 when a concurrent change makes the guarded update match nothing', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(current());
    db.clientAgreement.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.mark(as('BOSS'), CLIENT, AGREEMENT, markDto()),
    ).rejects.toThrow(
      new ConflictException(
        'The renewal was changed by someone else. Reload and try again.',
      ),
    );
    expect(db.clientAgreementRenewalChange.create).not.toHaveBeenCalled();
  });
});

describe('ClientAgreementRenewalsService.changes', () => {
  it('answers 404 out of scope and reads no history', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    const caller = as('RECRUITER');
    await expect(
      service.changes(caller, CLIENT, AGREEMENT, query()),
    ).rejects.toThrow(new NotFoundException('This agreement was not found.'));
    expect(db.clientAgreement.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: AGREEMENT, clientId: CLIENT },
          clientAgreementScope(caller),
        ],
      },
      select: { id: true },
    });
    expect(db.clientAgreementRenewalChange.findMany).not.toHaveBeenCalled();
  });

  it('lists newest first and shows dates as days and times as ISO text', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue({ id: AGREEMENT });
    db.clientAgreementRenewalChange.count.mockResolvedValue(1);
    db.clientAgreementRenewalChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        fromStatus: null,
        toStatus: 'RENEWED',
        previousExpiresOn: toDbDate('2027-03-31'),
        newExpiresOn: toDbDate('2028-03-31'),
        previousEffectiveOn: null,
        newEffectiveOn: toDbDate('2027-04-01'),
        versionNumber: 2,
        note: null,
        createdAt: new Date('2026-12-06T04:30:00Z'),
        changedBy: { id: ME, name: 'Deepa' },
      },
    ]);
    const page = await service.changes(as('BOSS'), CLIENT, AGREEMENT, query());
    expect(db.clientAgreementRenewalChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agreementId: AGREEMENT },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 20,
      }),
    );
    expect(db.clientAgreementRenewalChange.count).toHaveBeenCalledWith({
      where: { agreementId: AGREEMENT },
    });
    expect(page).toEqual({
      items: [
        expect.objectContaining({
          previousExpiresOn: '2027-03-31',
          newExpiresOn: '2028-03-31',
          previousEffectiveOn: null,
          newEffectiveOn: '2027-04-01',
          createdAt: '2026-12-06T04:30:00.000Z',
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    });
  });

  it('pages past the end to an empty page that keeps the total', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue({ id: AGREEMENT });
    db.clientAgreementRenewalChange.count.mockResolvedValue(3);
    const page = await service.changes(
      as('BOSS'),
      CLIENT,
      AGREEMENT,
      query({ page: 5, pageSize: 10 }),
    );
    expect(page).toEqual({ items: [], total: 3, page: 5, pageSize: 10 });
  });
});
