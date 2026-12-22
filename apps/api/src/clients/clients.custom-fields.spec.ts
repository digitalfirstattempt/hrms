import { BadRequestException, NotFoundException } from '@nestjs/common';
import { APP_SETTINGS, type AppSettingKey } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientsService } from './clients.service.js';
import type { ClientCoversService } from './client-covers.service.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';

vi.mock('../common/activity-notice.js', () => ({ notifyActivity: vi.fn() }));

vi.mock('./billing-terms.js', () => ({
  billingTermsFor: vi.fn(() => Promise.resolve(new Map())),
}));

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AGENCY = id(1);
const caller = (role: 'BOSS' | 'MANAGER' | 'TL' | 'ACCOUNTS', n: number) => ({
  agencyId: AGENCY,
  id: id(n),
  name: 'Deepa',
  role,
  reportsToId: role === 'TL' ? id(2) : null,
});
const BOSS = caller('BOSS', 1);
const MANAGER = caller('MANAGER', 2);
const TL = caller('TL', 3);
const ACCOUNTS = caller('ACCOUNTS', 4);

const settings = {
  get: vi.fn((key: AppSettingKey) =>
    Promise.resolve(APP_SETTINGS[key].default),
  ),
} as unknown as AppSettingsService;
const noRevisions = {
  ensureBaseline: () => Promise.resolve(),
  inForce: () => Promise.resolve(null),
} as unknown as FeeRevisionsService;

/** One live field of each new type, plus a SELECT, so each value rule is hit through the service. */
const defs = [
  { id: 'f-text', label: 'Notes', type: 'TEXT', options: [] },
  { id: 'f-area', label: 'Brief', type: 'TEXTAREA', options: [] },
  { id: 'f-multi', label: 'Zones', type: 'MULTISELECT', options: ['N', 'S'] },
  { id: 'f-url', label: 'Site', type: 'URL', options: [] },
  { id: 'f-mail', label: 'Billing mail', type: 'EMAIL', options: [] },
  { id: 'f-phone', label: 'Desk phone', type: 'PHONE', options: [] },
  { id: 'f-pick', label: 'Tier', type: 'SELECT', options: ['Gold', 'Silver'] },
];

const row = {
  id: id(10),
  status: 'ON_HOLD' as const,
  serviceType: 'RECRUITMENT' as const,
  feeModel: 'PER_JOINING' as const,
  manager: { id: id(2), name: 'Deepa' },
  closingDate: null,
  contractStartsOn: null,
  contractEndsOn: null,
  contacts: [],
  agreements: [],
  onboardingOwner: null,
  customFields: {} as Record<string, unknown>,
  archivedAt: null,
  createdAt: new Date('2026-11-29T00:00:00.000Z'),
};
const LOCKED = {
  managerId: id(2),
  status: 'ON_HOLD' as const,
  contractStartsOn: null,
  contractEndsOn: null,
  onboardingOwnerId: null,
  customFields: { 'f-pick': 'Gold', 'f-hidden': 'secret' } as unknown,
};

// T-2421 (D-22407): custom values on clients.
describe('ClientsService custom fields', () => {
  const create = vi.fn();
  const update = vi.fn();
  const queryRaw = vi.fn();
  const clientFindFirst = vi.fn();
  const clientFindMany = vi.fn();
  const fieldFindMany = vi.fn();
  const tx = {
    client: {
      create,
      update,
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        commercialModel: 'FLAT',
        feePaise: null,
        feeBasisPoints: null,
        minFeePaise: null,
        feeRules: null,
        serviceType: 'RECRUITMENT',
        feeModel: 'PER_JOINING',
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    clientCommercialEdit: { createMany: vi.fn() },
    clientChange: { create: vi.fn() },
    onboardingOwnerChange: { create: vi.fn() },
    clientCommercialSnapshot: {
      aggregate: vi.fn().mockResolvedValue({ _max: { version: null } }),
      create: vi.fn(),
    },
    $queryRaw: queryRaw,
  };
  const prisma = {
    client: {
      findFirst: clientFindFirst,
      findMany: clientFindMany,
      count: vi.fn().mockResolvedValue(1),
    },
    customField: { findMany: fieldFindMany },
    user: { findFirst: vi.fn().mockResolvedValue({ id: id(2) }) },
    $transaction: vi.fn((fn: unknown) =>
      typeof fn === 'function' ? fn(tx) : Promise.all(fn as unknown[]),
    ),
  };
  const service = new ClientsService(
    prisma as unknown as PrismaService,
    settings,
    noRevisions,
    {} as unknown as ClientCoversService,
  );

  /** What the definitions query returns: the live-fields read, or the hidden-ids read. */
  function fields(hidden: string[] = []) {
    fieldFindMany.mockImplementation(
      (args: { where: { hiddenFromRoles?: unknown } }) =>
        Promise.resolve(
          args.where.hiddenFromRoles
            ? hidden.map((h) => ({ id: h }))
            : defs.filter((d) => !hidden.includes(d.id)),
        ),
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    fields();
    create.mockResolvedValue(row);
    update.mockResolvedValue(row);
    queryRaw.mockResolvedValue([LOCKED]);
    clientFindFirst.mockResolvedValue({
      id: id(10),
      managerId: id(2),
      serviceType: 'RECRUITMENT',
    });
    clientFindMany.mockResolvedValue([row]);
  });

  describe('create', () => {
    it.each([
      ['Owner', BOSS],
      ['Manager', MANAGER],
    ])('%s writes the checked values with the client', async (_n, who) => {
      create.mockResolvedValue({
        ...row,
        customFields: { 'f-text': 'VIP' },
      });
      const created = await service.create(who, {
        name: 'Deepa Industries',
        customFields: { 'f-text': ' VIP ', 'f-pick': null },
      });
      expect(create.mock.calls[0][0].data.customFields).toEqual({
        'f-text': 'VIP',
      });
      expect(create.mock.calls[0][0].data.agencyId).toBe(AGENCY);
      expect(created.customFields).toEqual({ 'f-text': 'VIP' });
    });

    it('stores an empty object and reads no definitions when none are sent', async () => {
      await service.create(BOSS, { name: 'Deepa Industries' });
      expect(create.mock.calls[0][0].data.customFields).toEqual({});
      expect(fieldFindMany).not.toHaveBeenCalled();
    });

    it('never passes the raw map into the row columns', async () => {
      await service.create(BOSS, {
        name: 'Deepa Industries',
        customFields: { 'f-area': 'Long brief' },
      });
      expect(create.mock.calls[0][0].data.customFields).toEqual({
        'f-area': 'Long brief',
      });
    });

    it('reads the definitions of the caller agency, live and CLIENT only', async () => {
      await service.create(MANAGER, {
        name: 'Deepa Industries',
        customFields: { 'f-text': 'a' },
      });
      expect(fieldFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            agencyId: AGENCY,
            entity: 'CLIENT',
            archivedAt: null,
            NOT: { hiddenFromRoles: { has: 'MANAGER' } },
          },
        }),
      );
      fieldFindMany.mockClear();
      await service.create(BOSS, {
        name: 'Deepa Industries',
        customFields: { 'f-text': 'a' },
      });
      expect(fieldFindMany.mock.calls[0][0].where).toEqual({
        agencyId: AGENCY,
        entity: 'CLIENT',
        archivedAt: null,
      });
    });

    it('refuses an unknown id (another agency, archived or deleted) with 400 and writes nothing', async () => {
      await expect(
        service.create(BOSS, {
          name: 'Deepa Industries',
          customFields: { 'other-agency-field': 'x' },
        }),
      ).rejects.toMatchObject({
        response: { message: ['This field no longer exists.'] },
      });
      expect(create).not.toHaveBeenCalled();
    });

    it('refuses a field hidden from the Manager as unknown', async () => {
      fields(['f-text']);
      await expect(
        service.create(MANAGER, {
          name: 'Deepa Industries',
          customFields: { 'f-text': 'x' },
        }),
      ).rejects.toThrow(BadRequestException);
      expect(create).not.toHaveBeenCalled();
    });

    it.each([
      ['TEXTAREA', { 'f-area': 'x'.repeat(2001) }, { 'f-area': 'Brief' }],
      ['MULTISELECT', { 'f-multi': ['E'] }, { 'f-multi': ['N', 'S'] }],
      ['URL', { 'f-url': 'ftp://x.in' }, { 'f-url': 'https://acme.in' }],
      ['EMAIL', { 'f-mail': 'nope' }, { 'f-mail': 'a@acme.in' }],
      ['PHONE', { 'f-phone': '123' }, { 'f-phone': '9876543210' }],
    ])(
      '%s: a wrong value is a 400, a good one is stored',
      async (_t, bad, good) => {
        await expect(
          service.create(BOSS, { name: 'Deepa Industries', customFields: bad }),
        ).rejects.toThrow(BadRequestException);
        expect(create).not.toHaveBeenCalled();
        await service.create(BOSS, {
          name: 'Deepa Industries',
          customFields: good,
        });
        expect(create.mock.calls[0][0].data.customFields).toMatchObject(good);
      },
    );

    it('checks the values on the caller transaction when one is passed', async () => {
      const txFields = vi.fn().mockResolvedValue(defs);
      const outer = {
        ...tx,
        customField: { findMany: txFields },
      };
      await service.create(
        BOSS,
        { name: 'Deepa Industries', customFields: { 'f-text': 'a' } },
        outer as never,
      );
      expect(txFields).toHaveBeenCalledTimes(1);
    });
  });

  describe('update', () => {
    it('merges an edit into the locked stored values and keeps the other ids', async () => {
      await service.update(BOSS, id(10), {
        city: 'Pune',
        customFields: { 'f-text': 'Renewed' },
      });
      const sql = String(queryRaw.mock.calls[0][0].join(' '));
      expect(sql).toContain('"customFields"');
      expect(sql).toContain('FOR UPDATE');
      const data = update.mock.calls[0][0].data;
      expect(data.city).toBe('Pune');
      expect(data.customFields).toEqual({
        'f-pick': 'Gold',
        'f-hidden': 'secret',
        'f-text': 'Renewed',
      });
    });

    it('null clears one value and leaves the rest', async () => {
      await service.update(MANAGER, id(10), {
        customFields: { 'f-pick': null },
      });
      expect(update.mock.calls[0][0].data.customFields).toEqual({
        'f-hidden': 'secret',
      });
    });

    it('does not write the column when no values are sent', async () => {
      await service.update(BOSS, id(10), { city: 'Pune' });
      expect(update.mock.calls[0][0].data).not.toHaveProperty('customFields');
      expect(fieldFindMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ select: expect.anything() }),
      );
    });

    it('refuses an unknown id with 400 before opening the transaction', async () => {
      await expect(
        service.update(BOSS, id(10), { customFields: { gone: 'x' } }),
      ).rejects.toMatchObject({
        response: { message: ['This field no longer exists.'] },
      });
      expect(update).not.toHaveBeenCalled();
    });

    it('a Manager cannot write a field hidden from them', async () => {
      fields(['f-pick']);
      await expect(
        service.update(MANAGER, id(10), { customFields: { 'f-pick': 'Gold' } }),
      ).rejects.toThrow(BadRequestException);
    });

    it('a client outside the write scope is a 404 and writes nothing', async () => {
      clientFindFirst.mockResolvedValue(null);
      await expect(
        service.update(MANAGER, id(10), { customFields: { 'f-text': 'x' } }),
      ).rejects.toThrow(NotFoundException);
      expect(update).not.toHaveBeenCalled();
    });

    it.each([
      ['TL', TL],
      ['Accounts', ACCOUNTS],
    ])('%s has no write scope: 404', async (_n, who) => {
      clientFindFirst.mockResolvedValue(null);
      await expect(
        service.update(who, id(10), { customFields: { 'f-text': 'x' } }),
      ).rejects.toThrow(NotFoundException);
    });

    it('is a 404 when the client was archived while the edit waited for the lock', async () => {
      queryRaw.mockResolvedValue([]);
      await expect(
        service.update(BOSS, id(10), { customFields: { 'f-text': 'x' } }),
      ).rejects.toThrow(NotFoundException);
    });

    it('strips hidden ids from the answer of an edit', async () => {
      fields(['f-hidden']);
      update.mockResolvedValue({
        ...row,
        customFields: { 'f-pick': 'Gold', 'f-hidden': 'secret' },
      });
      const res = await service.update(MANAGER, id(10), { city: 'Pune' });
      expect(res.customFields).toEqual({ 'f-pick': 'Gold' });
    });
  });

  describe('reads hide fields per role', () => {
    const stored = {
      ...row,
      customFields: { 'f-pick': 'Gold', 'f-hidden': 'secret', junk: { a: 1 } },
    };

    it('the Owner sees every value and no hidden lookup runs', async () => {
      clientFindMany.mockResolvedValue([stored]);
      const page = await service.list(BOSS, {
        page: 1,
        pageSize: 20,
        sort: 'name',
      });
      expect(page.items[0].customFields).toEqual({
        'f-pick': 'Gold',
        'f-hidden': 'secret',
      });
      expect(fieldFindMany).not.toHaveBeenCalled();
    });

    it.each([
      ['Manager', MANAGER],
      ['TL', TL],
      ['Accounts', ACCOUNTS],
    ])('%s: the hidden id is absent from list and detail', async (_n, who) => {
      fields(['f-hidden']);
      clientFindMany.mockResolvedValue([stored, stored]);
      const page = await service.list(who, {
        page: 1,
        pageSize: 20,
        sort: 'name',
      });
      for (const item of page.items) {
        expect(item.customFields).toEqual({ 'f-pick': 'Gold' });
      }
      expect(fieldFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            agencyId: AGENCY,
            entity: 'CLIENT',
            hiddenFromRoles: { has: who.role },
          },
        }),
      );
      clientFindFirst.mockResolvedValue(stored);
      const one = await service.findOne(who, id(10));
      expect(one.customFields).toEqual({ 'f-pick': 'Gold' });
    });

    it('a role with nothing hidden sees everything', async () => {
      fields([]);
      clientFindFirst.mockResolvedValue(stored);
      const one = await service.findOne(TL, id(10));
      expect(one.customFields).toEqual({
        'f-pick': 'Gold',
        'f-hidden': 'secret',
      });
    });

    it('an out-of-scope client is a 404 on read', async () => {
      clientFindFirst.mockResolvedValue(null);
      await expect(service.findOne(TL, id(10))).rejects.toThrow(
        NotFoundException,
      );
    });

    it('reads a hidden lookup bound to the caller agency only', async () => {
      fields(['f-hidden']);
      await service.list(ACCOUNTS, { page: 1, pageSize: 20, sort: 'name' });
      expect(fieldFindMany.mock.calls[0][0].where.agencyId).toBe(AGENCY);
    });
  });
});
