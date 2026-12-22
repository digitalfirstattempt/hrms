import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  APP_SETTINGS,
  CLIENT_NOT_APPROVED_MESSAGE,
  MANAGEMENT_ROLES,
  clientFieldRefusal,
  commercialModelRefusal,
  type AppSettingKey,
} from '@fa/shared';
import { clientScope, clientWriteScope } from '../common/data-scope.js';
import { COMMERCIAL_CHANGE_APPROVAL_REASON } from './client-commercial-edits.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientContactsService } from './client-contacts.service.js';
import { decidablePendingRevision } from './fee-revisions.js';
import {
  ClientsService,
  managerIdFor,
  parseClientCode,
} from './clients.service.js';
import type { ClientCoversService } from './client-covers.service.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';
import { notifyActivity } from '../common/activity-notice.js';

vi.mock('./billing-terms.js', () => ({
  billingTermsFor: vi.fn(() => Promise.resolve(new Map())),
}));
vi.mock('../common/activity-notice.js', () => ({ notifyActivity: vi.fn() }));

/** Settings at their registry defaults, like an Owner who changed nothing. */
const settings = {
  get: vi.fn((key: AppSettingKey) =>
    Promise.resolve(APP_SETTINGS[key].default),
  ),
} as unknown as AppSettingsService;

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(1),
  name: 'Deepa',
  role: 'BOSS' as const,
  reportsToId: null,
};
const MANAGER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(2),
  name: 'Deepa',
  role: 'MANAGER' as const,
  reportsToId: id(1),
};

/** The locked read inside `update`: manager, status and contract dates before the edit. */
const LOCKED = {
  managerId: id(5),
  status: 'ACTIVE' as const,
  contractStartsOn: null,
  contractEndsOn: null,
  onboardingOwnerId: null,
};

const row = {
  id: id(10),
  status: 'ACTIVE' as const,
  serviceType: 'RECRUITMENT' as const,
  feeModel: 'PER_JOINING' as const,
  manager: { id: id(5), name: 'Deepa' },
  closingDate: null,
  contractStartsOn: null,
  contractEndsOn: null,
  contacts: [],
  agreements: [],
  onboardingOwner: null,
  archivedAt: null,
  createdAt: new Date('2026-10-09T00:00:00.000Z'),
};

/** The fee-revision service is not under test here; the e2e spec covers it. */
const noRevisions = {
  ensureBaseline: () => Promise.resolve(),
  recordApprovedToday: () => Promise.resolve(),
  cancelPending: () => Promise.resolve(),
  inForce: () => Promise.resolve(null),
  createPending: () => Promise.resolve(),
} as unknown as FeeRevisionsService;

/** The cover service is not under test here; its own spec covers `endAllForArchive`. */
const noCovers = {
  endAllForArchive: vi.fn().mockResolvedValue(undefined),
} as unknown as ClientCoversService;

describe('parseClientCode', () => {
  it.each([
    ['CLI-0001', 1],
    ['cli-12', 12],
    ['CLI 7', 7],
    ['0042', 42],
    ['42', 42],
  ])('%s is code %d', (q, code) => {
    expect(parseClientCode(q)).toBe(code);
  });

  it.each(['Deepa', 'CLI-', '12a', '1234567890'])('%s is no code', (q) => {
    expect(parseClientCode(q)).toBeNull();
  });
});

describe('managerIdFor', () => {
  it('the Owner names a manager on create, or runs the client themselves', () => {
    expect(managerIdFor(BOSS, id(5))).toBe(id(5));
    expect(managerIdFor(BOSS, undefined)).toBe(BOSS.id);
  });

  it('the Owner keeps or changes the manager on update', () => {
    expect(managerIdFor(BOSS, undefined, id(5))).toBe(id(5));
    expect(managerIdFor(BOSS, id(6), id(5))).toBe(id(6));
  });

  it('a Manager always runs their own clients', () => {
    expect(managerIdFor(MANAGER, undefined)).toBe(MANAGER.id);
    expect(managerIdFor(MANAGER, MANAGER.id, MANAGER.id)).toBe(MANAGER.id);
  });

  it('a Manager cannot name another manager', () => {
    expect(() => managerIdFor(MANAGER, id(5))).toThrow(ForbiddenException);
    expect(() => managerIdFor(MANAGER, id(5), MANAGER.id)).toThrow(
      ForbiddenException,
    );
  });
});

describe('ClientsService rules', () => {
  let clientFindFirst: ReturnType<typeof vi.fn>;
  let userFindFirst: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let changeCreate: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let snapshotCreate: ReturnType<typeof vi.fn>;
  let service: ClientsService;
  const liveClient = vi.fn();

  beforeEach(() => {
    clientFindFirst = vi.fn();
    userFindFirst = vi.fn();
    create = vi.fn().mockResolvedValue(row);
    update = vi.fn().mockResolvedValue(row);
    changeCreate = vi.fn();
    // The locked read inside `update`: the manager and status before the edit.
    queryRaw = vi.fn().mockResolvedValue([LOCKED]);
    snapshotCreate = vi.fn();
    const tx = {
      client: {
        create,
        update,
        findUniqueOrThrow: liveClient.mockResolvedValue({
          commercialModel: 'FLAT',
          feePaise: null,
          feeBasisPoints: null,
          minFeePaise: null,
          feeBase: null,
          feeRules: null,
          serviceType: 'RECRUITMENT',
          feeModel: 'PER_JOINING',
        }),
        // Not approved, so a commercial edit sends nothing back to pending (T-2052).
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      clientCommercialEdit: { createMany: vi.fn() },
      clientChange: { create: changeCreate },
      onboardingOwnerChange: { create: vi.fn() },
      clientCommercialSnapshot: {
        aggregate: vi.fn().mockResolvedValue({ _max: { version: null } }),
        create: snapshotCreate,
      },
      $queryRaw: queryRaw,
    };
    const prisma = {
      customField: { findMany: vi.fn().mockResolvedValue([]) },
      client: { findFirst: clientFindFirst },
      user: { findFirst: userFindFirst },
      $transaction: vi.fn((fn: unknown) => {
        if (typeof fn === 'function') return fn(tx);
        if (Array.isArray(fn)) return Promise.all(fn);
        return Promise.resolve(fn);
      }),
    } as unknown as PrismaService;
    service = new ClientsService(prisma, settings, noRevisions, noCovers);
  });

  it('sets the manager and creator from the session for a Manager', async () => {
    userFindFirst.mockResolvedValueOnce({ id: MANAGER.id });
    await service.create(MANAGER, { name: 'Deepa Textiles' });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          managerId: MANAGER.id,
          createdById: MANAGER.id,
        }),
      }),
    );
  });

  it('starts a new client pending and On hold, and refuses Active (T-2052, D-2171)', async () => {
    userFindFirst.mockResolvedValueOnce({ id: MANAGER.id });
    await service.create(MANAGER, { name: 'Deepa Textiles' });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          approvalStatus: 'PENDING',
          status: 'ON_HOLD',
        }),
      }),
    );
    await expect(
      service.create(MANAGER, { name: 'Deepa Textiles', status: 'ACTIVE' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a manager who is not an active Manager or the Owner', async () => {
    userFindFirst.mockResolvedValueOnce(null);
    await expect(
      service.create(BOSS, { name: 'Deepa Textiles', managerId: id(5) }),
    ).rejects.toThrow(BadRequestException);
    expect(userFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: id(5),
          agencyId: BOSS.agencyId,
          role: { in: [...MANAGEMENT_ROLES] },
          archivedAt: null,
        },
      }),
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("an edit outside the Manager's clients is a 404", async () => {
    clientFindFirst.mockResolvedValueOnce(null);
    await expect(
      service.update(MANAGER, id(10), { name: 'Deepa' }),
    ).rejects.toThrow(NotFoundException);
    expect(clientFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(10) },
            { archivedAt: null },
            { managerId: MANAGER.id },
          ],
        },
      }),
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('writes the first change row with the client, in the same transaction', async () => {
    userFindFirst.mockResolvedValueOnce({ id: MANAGER.id });
    await service.create(MANAGER, { name: 'Deepa Textiles' });
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        clientId: id(10),
        toManagerId: MANAGER.id,
        toStatus: 'ACTIVE',
        toContractStartsOn: null,
        toContractEndsOn: null,
        changedById: MANAGER.id,
      },
    });
  });

  it('tells the Owners and the client Manager of the new client, stamped with the client (T-2452)', async () => {
    vi.mocked(notifyActivity).mockClear();
    userFindFirst.mockResolvedValueOnce({ id: MANAGER.id });
    await service.create(MANAGER, { name: 'Deepa Textiles' });
    expect(notifyActivity).toHaveBeenCalledTimes(1);
    const [, actor, notice] = vi.mocked(notifyActivity).mock.calls[0]!;
    expect(actor).toBe(MANAGER);
    expect(notice).toMatchObject({
      kind: 'CLIENT_CREATED',
      userIds: [MANAGER.id],
      clientId: id(10),
    });
    expect(notice.message('Tina')).toMatch(/^Tina added the client /);
  });

  it('tells nobody when the create is refused (T-2452)', async () => {
    vi.mocked(notifyActivity).mockClear();
    await expect(
      service.create(MANAGER, { name: 'Deepa Textiles', status: 'ACTIVE' }),
    ).rejects.toThrow();
    expect(notifyActivity).not.toHaveBeenCalled();
  });

  it('writes the first commercial snapshot with the client, and another when the fee changes (T-893)', async () => {
    userFindFirst.mockResolvedValueOnce({ id: MANAGER.id });
    await service.create(MANAGER, { name: 'Deepa Textiles' });
    expect(snapshotCreate).toHaveBeenCalledTimes(1);
    expect(snapshotCreate.mock.calls[0]?.[0]).toMatchObject({
      data: {
        clientId: id(10),
        version: 1,
        model: 'FLAT',
        changedById: MANAGER.id,
      },
    });

    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    update.mockResolvedValueOnce({ ...row, feePaise: 500000 });
    await service.update(BOSS, id(10), { feePaise: 500000 });
    expect(snapshotCreate).toHaveBeenCalledTimes(2);

    snapshotCreate.mockClear();
    await service.update(BOSS, id(10), { city: 'Pune' });
    expect(snapshotCreate).not.toHaveBeenCalled();
  });

  it.each([null, 0])(
    'refuses an Owner fee of %j on a per-head client and writes nothing (T-2507)',
    async (feePaise) => {
      clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
      queryRaw.mockResolvedValueOnce([{ ...LOCKED, feePaise: 100000 }]);
      liveClient.mockResolvedValue({
        commercialModel: 'PER_HEAD',
        feePaise: 100000,
        feeBasisPoints: null,
        minFeePaise: null,
        feeBase: null,
        feeRules: null,
        serviceType: 'PAYROLL_STAFFING',
        feeModel: 'RETAINER',
      });
      await expect(
        service.update(BOSS, id(10), { feePaise }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(update).not.toHaveBeenCalled();
    },
  );

  it('logs a changed manager and status with from and to, by the caller', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    userFindFirst.mockResolvedValueOnce({ id: id(6) });
    update.mockResolvedValueOnce({
      ...row,
      status: 'ON_HOLD',
      manager: { id: id(6), name: 'Deepa' },
    });
    await service.update(BOSS, id(10), { managerId: id(6), status: 'ON_HOLD' });
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        clientId: id(10),
        fromManagerId: id(5),
        toManagerId: id(6),
        fromStatus: 'ACTIVE',
        toStatus: 'ON_HOLD',
        fromContractStartsOn: null,
        toContractStartsOn: null,
        fromContractEndsOn: null,
        toContractEndsOn: null,
        changedById: BOSS.id,
      },
    });
  });

  it('writes no change row when only other fields change', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    await service.update(BOSS, id(10), { name: 'Deepa Traders' });
    expect(update).toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('logs a changed contract date with the old and new dates, by the caller (T-773)', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    queryRaw.mockResolvedValueOnce([
      { ...LOCKED, contractEndsOn: '2026-11-30' },
    ]);
    update.mockResolvedValueOnce({
      ...row,
      contractStartsOn: new Date('2026-04-01T00:00:00.000Z'),
      contractEndsOn: new Date('2027-03-31T00:00:00.000Z'),
    });
    await service.update(BOSS, id(10), {
      contractStartsOn: '2026-04-01',
      contractEndsOn: '2027-03-31',
    });
    expect(update.mock.calls[0][0].data).toMatchObject({
      contractStartsOn: new Date('2026-04-01T00:00:00.000Z'),
      contractEndsOn: new Date('2027-03-31T00:00:00.000Z'),
    });
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        clientId: id(10),
        fromManagerId: id(5),
        toManagerId: id(5),
        fromStatus: 'ACTIVE',
        toStatus: 'ACTIVE',
        fromContractStartsOn: null,
        toContractStartsOn: new Date('2026-04-01T00:00:00.000Z'),
        fromContractEndsOn: new Date('2026-11-30T00:00:00.000Z'),
        toContractEndsOn: new Date('2027-03-31T00:00:00.000Z'),
        changedById: BOSS.id,
      },
    });
  });

  it('writes no change row when a contract date is sent unchanged (T-773)', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    queryRaw.mockResolvedValueOnce([
      { ...LOCKED, contractEndsOn: '2027-03-31' },
    ]);
    update.mockResolvedValueOnce({
      ...row,
      contractEndsOn: new Date('2027-03-31T00:00:00.000Z'),
    });
    await service.update(BOSS, id(10), { contractEndsOn: '2027-03-31' });
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('refuses an end before the start on create, and writes nothing (T-773)', async () => {
    userFindFirst.mockResolvedValueOnce({ id: MANAGER.id });
    await expect(
      service.create(MANAGER, {
        name: 'Deepa',
        contractStartsOn: '2026-12-01',
        contractEndsOn: '2026-11-30',
      }),
    ).rejects.toThrow('The contract end date cannot be before its start date.');
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a recruitment-only field or a recruitment model on a Payroll Staffing client, and writes nothing (T-2344)', async () => {
    userFindFirst.mockResolvedValue({ id: MANAGER.id });
    await expect(
      service.create(MANAGER, {
        name: 'Deepa',
        serviceType: 'PAYROLL_STAFFING',
        targetJoinings: 4,
      }),
    ).rejects.toThrow(
      'Target joinings is for recruitment clients. Leave it empty on a Payroll Staffing client.',
    );
    await expect(
      service.create(MANAGER, {
        name: 'Deepa',
        serviceType: 'PAYROLL_STAFFING',
        feeModel: 'PER_SELECTION',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(MANAGER, {
        name: 'Deepa',
        serviceType: 'PAYROLL_STAFFING',
        commercial: { model: 'PER_HEAD', feePaise: 100 },
      }),
    ).rejects.toThrow(/Only the Owner can set commercial terms/);
    expect(create).not.toHaveBeenCalled();
    // The default fee model and an empty field pass.
    await service.create(MANAGER, {
      name: 'Deepa',
      serviceType: 'PAYROLL_STAFFING',
      feeModel: 'PER_JOINING',
      targetJoinings: null,
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('checks an end sent alone against the stored start, under the lock (T-773)', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    queryRaw.mockResolvedValueOnce([
      { ...LOCKED, contractStartsOn: '2026-12-01' },
    ]);
    await expect(
      service.update(BOSS, id(10), { contractEndsOn: '2026-11-30' }),
    ).rejects.toThrow(BadRequestException);
    expect(update).not.toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('allows an end on the start day, and clearing a date (T-773)', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    queryRaw.mockResolvedValueOnce([
      { ...LOCKED, contractStartsOn: '2026-12-01' },
    ]);
    await service.update(BOSS, id(10), { contractEndsOn: '2026-12-01' });
    queryRaw.mockResolvedValueOnce([
      { ...LOCKED, contractStartsOn: '2026-12-01' },
    ]);
    await service.update(BOSS, id(10), { contractStartsOn: null });
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1][0].data.contractStartsOn).toBeNull();
  });

  it('a client archived before the lock is a 404 and nothing is written', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.update(BOSS, id(10), { name: 'Deepa' }),
    ).rejects.toThrow(NotFoundException);
    expect(update).not.toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('a client moved to another manager after the scope check is a 409 and nothing is written', async () => {
    // The Manager passed `editable` as the manager, then the Owner reassigned the client; the
    // locked read now shows someone else.
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: MANAGER.id });
    queryRaw.mockResolvedValueOnce([LOCKED]);
    await expect(
      service.update(MANAGER, id(10), { managerId: MANAGER.id }),
    ).rejects.toThrow(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('an Owner edit that names no manager still goes through when the client moved, and logs the locked manager (T-462)', async () => {
    // `editable` read manager id(4); behind the lock it is id(5). The Owner's right to edit does
    // not depend on the manager and the body names none, so nothing stale is written back.
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(4) });
    update.mockResolvedValueOnce({ ...row, status: 'ON_HOLD' });
    await service.update(BOSS, id(10), { status: 'ON_HOLD' });
    expect(update.mock.calls[0][0].data.managerId).toBeUndefined();
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        clientId: id(10),
        fromManagerId: id(5),
        toManagerId: id(5),
        fromStatus: 'ACTIVE',
        toStatus: 'ON_HOLD',
        fromContractStartsOn: null,
        toContractStartsOn: null,
        fromContractEndsOn: null,
        toContractEndsOn: null,
        changedById: BOSS.id,
      },
    });
  });

  it('an Owner edit that names a manager is a 409 when the client moved after the scope check', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(4) });
    await expect(
      service.update(BOSS, id(10), { managerId: id(4), status: 'ON_HOLD' }),
    ).rejects.toThrow(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('a Manager edit that names no manager is a 409 when the client moved after the scope check', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: MANAGER.id });
    await expect(
      service.update(MANAGER, id(10), { name: 'Deepa' }),
    ).rejects.toThrow(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('checks a new manager only when it changes', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    await service.update(BOSS, id(10), { name: 'Deepa' });
    expect(userFindFirst).not.toHaveBeenCalled();

    userFindFirst.mockResolvedValueOnce({ id: id(6) });
    await service.update(BOSS, id(10), { managerId: id(6) });
    expect(userFindFirst).toHaveBeenCalledTimes(1);
  });

  it('rejects duplicate client conflict on create', async () => {
    userFindFirst.mockResolvedValueOnce({ id: MANAGER.id });
    create.mockRejectedValueOnce(
      new ConflictException('A client with this name or code already exists.'),
    );
    await expect(
      service.create(MANAGER, { name: 'Duplicate Client' }),
    ).rejects.toThrow(ConflictException);
  });

  it('enforces boundary rules: Manager cannot reassign client to another manager under userEditScope', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: MANAGER.id });
    await expect(
      service.update(MANAGER, id(10), { managerId: id(99) }),
    ).rejects.toThrow(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('ClientsService queries and archive', () => {
  let clientFindFirst: ReturnType<typeof vi.fn>;
  let clientFindMany: ReturnType<typeof vi.fn>;
  let clientCount: ReturnType<typeof vi.fn>;
  let clientUpdateMany: ReturnType<typeof vi.fn>;
  let clientFindUniqueOrThrow: ReturnType<typeof vi.fn>;
  let changeFindMany: ReturnType<typeof vi.fn>;
  let changeCount: ReturnType<typeof vi.fn>;
  let service: ClientsService;

  const sampleRow = {
    id: id(10),
    code: 101,
    name: 'Acme Technologies',
    status: 'ACTIVE' as const,
    industry: 'Software',
    gstin: '29ABCDE1234F1Z5',
    address: 'Indiranagar',
    city: 'Bengaluru',
    state: 'Karnataka',
    billingDays: 30,
    feeModel: 'PER_JOINING' as const,
    serviceType: 'RECRUITMENT' as const,
    feePaise: 8000000,
    targetJoinings: 5,
    closingDate: new Date('2026-12-31T00:00:00.000Z'),
    manager: { id: id(5), name: 'Deepa' },
    contacts: [
      {
        id: id(20),
        name: 'Anita Roy',
        email: 'anita@acme.com',
        phone: '9876543210',
      },
    ],
    agreements: [],
    archivedAt: null,
    archivedBy: null,
    createdAt: new Date('2026-10-09T00:00:00.000Z'),
  };

  beforeEach(() => {
    clientFindFirst = vi.fn();
    clientFindMany = vi.fn().mockResolvedValue([sampleRow]);
    clientCount = vi.fn().mockResolvedValue(1);
    clientUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    clientFindUniqueOrThrow = vi.fn().mockResolvedValue(sampleRow);
    changeFindMany = vi.fn().mockResolvedValue([]);
    changeCount = vi.fn().mockResolvedValue(0);

    const prisma = {
      customField: { findMany: vi.fn().mockResolvedValue([]) },
      client: {
        findFirst: clientFindFirst,
        findMany: clientFindMany,
        count: clientCount,
        updateMany: clientUpdateMany,
        findUniqueOrThrow: clientFindUniqueOrThrow,
      },
      clientChange: {
        findMany: changeFindMany,
        count: changeCount,
      },
      $transaction: vi.fn((fn: unknown) => {
        if (typeof fn === 'function') {
          return fn(prisma);
        }
        if (Array.isArray(fn)) {
          return Promise.all(fn);
        }
        return Promise.resolve(fn);
      }),
    } as unknown as PrismaService;

    service = new ClientsService(prisma, settings, noRevisions, noCovers);
  });

  describe('list', () => {
    it('returns active clients in caller scope with pagination and formatted response', async () => {
      const result = await service.list(BOSS, {
        page: 1,
        pageSize: 10,
        sort: 'name',
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: id(10),
        code: 101,
        name: 'Acme Technologies',
        status: 'ACTIVE',
        primaryContact: {
          id: id(20),
          name: 'Anita Roy',
        },
        closingDate: '2026-12-31',
        archivedAt: null,
      });
      expect(result.total).toBe(1);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(10);
    });

    it('sets contractEndsInDays only for a contract ending within 7 India days (T-773)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      // 23:00 UTC on 31 Oct is already 1 Nov in India.
      vi.setSystemTime(new Date('2026-10-31T23:00:00Z'));
      try {
        const endsOn = (value: string | null) =>
          clientFindMany.mockResolvedValueOnce([
            {
              ...sampleRow,
              contractEndsOn: value ? new Date(`${value}T00:00:00.000Z`) : null,
            },
          ]);
        const days = async (value: string | null) => {
          endsOn(value);
          const { items } = await service.list(BOSS, {
            page: 1,
            pageSize: 10,
            sort: 'name',
          });
          return items[0]?.contractEndsInDays;
        };
        expect(await days('2026-11-07')).toBe(6);
        expect(await days('2026-11-08')).toBe(7);
        expect(await days('2026-11-09')).toBeNull();
        expect(await days('2026-10-31')).toBeNull();
        expect(await days(null)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('filters by status and managerId when provided', async () => {
      await service.list(BOSS, {
        page: 1,
        pageSize: 10,
        sort: '-createdAt',
        status: 'ON_HOLD',
        managerId: id(5),
      });

      expect(clientFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: expect.arrayContaining([
              { status: 'ON_HOLD' },
              { managerId: id(5) },
            ]),
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        }),
      );
    });

    it('filters by service type when provided (T-892)', async () => {
      await service.list(BOSS, {
        page: 1,
        pageSize: 10,
        sort: 'name',
        serviceType: 'PAYROLL_STAFFING',
      });

      expect(clientFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: expect.arrayContaining([{ serviceType: 'PAYROLL_STAFFING' }]),
          },
        }),
      );
    });

    it('filters by search q matching string fields or client code', async () => {
      await service.list(BOSS, {
        page: 1,
        pageSize: 10,
        sort: 'code',
        q: 'CLI-0101',
      });

      expect(clientFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: expect.arrayContaining([
              expect.objectContaining({
                OR: expect.arrayContaining([{ code: 101 }]),
              }),
            ]),
          },
        }),
      );
    });

    it('filters by search q with text when not a client code', async () => {
      await service.list(BOSS, {
        page: 1,
        pageSize: 10,
        sort: '-name',
        q: 'Bengaluru',
      });

      expect(clientFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: expect.arrayContaining([
              expect.objectContaining({
                OR: expect.arrayContaining([
                  { city: { contains: 'Bengaluru', mode: 'insensitive' } },
                ]),
              }),
            ]),
          },
        }),
      );
    });
  });

  describe('findOne', () => {
    it('returns client in scope with primary contact formatted', async () => {
      clientFindFirst.mockResolvedValueOnce(sampleRow);

      const result = await service.findOne(BOSS, id(10));
      expect(result).toMatchObject({
        id: id(10),
        name: 'Acme Technologies',
        primaryContact: { id: id(20), name: 'Anita Roy' },
      });
    });

    it.each([
      [0, { days: 0, source: 'CLIENT' }],
      [45, { days: 45, source: 'CLIENT' }],
      [null, { days: 30, source: 'DEFAULT' }],
    ])(
      'names the payment days billing uses for credit days %s (T-2508)',
      async (creditDays, paymentTerms) => {
        clientFindFirst.mockResolvedValueOnce({ ...sampleRow, creditDays });
        const result = await service.findOne(BOSS, id(10));
        expect(result).toMatchObject({ creditDays, paymentTerms });
      },
    );

    it('returns primaryContact as null when contacts list is empty', async () => {
      clientFindFirst.mockResolvedValueOnce({
        ...sampleRow,
        contacts: [],
        agreements: [],
      });

      const result = await service.findOne(BOSS, id(10));
      expect(result.primaryContact).toBeNull();
    });

    it('throws 404 when client is not found or out of scope', async () => {
      clientFindFirst.mockResolvedValueOnce(null);

      await expect(service.findOne(MANAGER, id(999))).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('changes', () => {
    it('returns client audit change history ordered newest first', async () => {
      clientFindFirst.mockResolvedValueOnce({ id: id(10) });
      const changeRows = [
        {
          id: id(50),
          fromManager: { id: id(5), name: 'Deepa' },
          toManager: { id: id(6), name: 'Rahul' },
          fromStatus: 'ACTIVE' as const,
          toStatus: 'ON_HOLD' as const,
          changedBy: { id: BOSS.id, name: 'Boss' },
          createdAt: new Date('2026-10-10T10:00:00.000Z'),
        },
      ];
      changeFindMany.mockResolvedValueOnce(changeRows);
      changeCount.mockResolvedValueOnce(1);

      const result = await service.changes(BOSS, id(10), {
        page: 1,
        pageSize: 10,
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: id(50),
        fromStatus: 'ACTIVE',
        toStatus: 'ON_HOLD',
        createdAt: '2026-10-10T10:00:00.000Z',
      });
      expect(result.total).toBe(1);
    });

    it('throws 404 when client is not found in scope for changes query', async () => {
      clientFindFirst.mockResolvedValueOnce(null);

      await expect(
        service.changes(MANAGER, id(999), { page: 1, pageSize: 10 }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('archive', () => {
    it('archives active client in scope, setting archivedAt and archivedById', async () => {
      clientFindFirst.mockResolvedValueOnce({
        id: id(10),
        managerId: MANAGER.id,
      });
      const archivedDate = new Date('2026-10-24T10:00:00.000Z');
      clientFindUniqueOrThrow.mockResolvedValueOnce({
        ...sampleRow,
        archivedAt: archivedDate,
        archivedBy: { id: BOSS.id, name: 'Boss' },
      });

      const result = await service.archive(BOSS, id(10));

      expect(clientUpdateMany).toHaveBeenCalledWith({
        where: { id: id(10), archivedAt: null },
        data: { archivedAt: expect.any(Date), archivedById: BOSS.id },
      });
      // Covers end in the same transaction as the archive (inside the tx, not after it).
      expect(noCovers.endAllForArchive).toHaveBeenCalledWith(
        expect.anything(),
        id(10),
      );
      expect(result.archivedAt).toBe(archivedDate.toISOString());
      expect(result.archivedBy).toEqual({ id: BOSS.id, name: 'Boss' });
    });

    it('throws 404 when client is outside caller scope or not found', async () => {
      clientFindFirst.mockResolvedValueOnce(null);

      await expect(service.archive(MANAGER, id(10))).rejects.toThrow(
        NotFoundException,
      );
      expect(clientUpdateMany).not.toHaveBeenCalled();
    });

    it('throws 404 when client was already archived before the update', async () => {
      clientFindFirst.mockResolvedValueOnce({
        id: id(10),
        managerId: BOSS.id,
      });
      clientUpdateMany.mockResolvedValueOnce({ count: 0 });

      vi.mocked(noCovers.endAllForArchive).mockClear();

      await expect(service.archive(BOSS, id(10))).rejects.toThrow(
        NotFoundException,
      );
      expect(noCovers.endAllForArchive).not.toHaveBeenCalled();
    });

    it('validates client archiving preserves open requirements and existing contacts without deletion', async () => {
      // Archive marks the client row with archivedAt; child records (requirements, contacts)
      // are not cascade-deleted so historical reporting remains intact.
      clientFindFirst.mockResolvedValueOnce({
        id: id(10),
        managerId: BOSS.id,
      });
      clientUpdateMany.mockResolvedValueOnce({ count: 1 });
      clientFindUniqueOrThrow.mockResolvedValueOnce({
        ...sampleRow,
        contacts: [sampleRow.contacts[0]],
        archivedAt: new Date('2026-10-24T10:00:00.000Z'),
      });

      const result = await service.archive(BOSS, id(10));
      expect(result.primaryContact).not.toBeNull();
      expect(result.archivedAt).toBeTruthy();
    });
  });
});

describe('ClientsService list, findOne, archive and history', () => {
  const sampleClient = {
    id: id(10),
    code: 1,
    name: 'Deepa Corp',
    status: 'ACTIVE' as const,
    serviceType: 'RECRUITMENT' as const,
    feeModel: 'PER_JOINING' as const,
    manager: { id: id(5), name: 'Deepa' },
    closingDate: new Date('2026-10-15T00:00:00.000Z'),
    contacts: [],
    agreements: [],
    archivedAt: null,
    createdAt: new Date('2026-10-09T00:00:00.000Z'),
  };

  it('lists clients with filters and code search', async () => {
    const prisma = {
      $transaction: vi.fn().mockResolvedValue([[sampleClient], 1]),
      client: {
        findMany: vi.fn(),
        count: vi.fn(),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma, settings, noRevisions, noCovers);
    const res = await s.list(BOSS, {
      page: 1,
      pageSize: 20,
      sort: 'name',
      status: 'ACTIVE',
      managerId: id(5),
      q: 'CLI-0001',
    });

    expect(res.total).toBe(1);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.name).toBe('Deepa Corp');
    expect(res.items[0]?.closingDate).toBe('2026-10-15');
  });

  it('findOne returns a client or throws 404', async () => {
    const prisma = {
      client: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(sampleClient)
          .mockResolvedValueOnce(null),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma, settings, noRevisions, noCovers);
    const found = await s.findOne(BOSS, id(10));
    expect(found.id).toBe(id(10));

    await expect(s.findOne(BOSS, id(99))).rejects.toThrow(NotFoundException);
  });

  it('archive sets archivedAt and returns the archived client', async () => {
    const prisma = {
      $transaction: vi.fn((fn: (t: unknown) => unknown) => fn(prisma)),
      client: {
        findFirst: vi.fn().mockResolvedValue({ id: id(10), managerId: id(5) }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          ...sampleClient,
          archivedAt: new Date('2026-10-25T12:00:00.000Z'),
        }),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma, settings, noRevisions, noCovers);
    const archived = await s.archive(BOSS, id(10));
    expect(archived.archivedAt).toBeTruthy();
  });

  it('archive throws 404 when client is already archived concurrently', async () => {
    const prisma = {
      $transaction: vi.fn((fn: (t: unknown) => unknown) => fn(prisma)),
      client: {
        findFirst: vi.fn().mockResolvedValue({ id: id(10), managerId: id(5) }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma, settings, noRevisions, noCovers);
    await expect(s.archive(BOSS, id(10))).rejects.toThrow(NotFoundException);
  });

  it('changes returns paginated changes or throws 404 for missing client', async () => {
    const changeRow = {
      id: id(30),
      fromManager: null,
      toManager: { id: id(5), name: 'Deepa' },
      fromStatus: null,
      toStatus: 'ACTIVE' as const,
      changedBy: { id: BOSS.id, name: 'Boss' },
      createdAt: new Date('2026-10-10T10:00:00.000Z'),
    };

    const prisma = {
      client: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: id(10) })
          .mockResolvedValueOnce(null),
      },
      clientChange: {
        findMany: vi.fn(),
        count: vi.fn(),
      },
      $transaction: vi.fn().mockResolvedValue([[changeRow], 1]),
    } as unknown as PrismaService;

    const s = new ClientsService(prisma, settings, noRevisions, noCovers);
    const history = await s.changes(BOSS, id(10), { page: 1, pageSize: 10 });
    expect(history.total).toBe(1);
    expect(history.items[0]?.toStatus).toBe('ACTIVE');
    expect(history.items[0]?.createdAt).toBe('2026-10-10T10:00:00.000Z');

    await expect(
      s.changes(BOSS, id(99), { page: 1, pageSize: 10 }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('ClientContactsService primary contact', () => {
  let updateMany: ReturnType<typeof vi.fn>;
  let contactCreate: ReturnType<typeof vi.fn>;
  let contactUpdate: ReturnType<typeof vi.fn>;
  let contactFindFirst: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: ClientContactsService;

  beforeEach(() => {
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    contactCreate = vi.fn().mockResolvedValue({ id: id(20), archivedAt: null });
    contactUpdate = vi.fn().mockResolvedValue({ id: id(20), archivedAt: null });
    contactFindFirst = vi.fn().mockResolvedValue({ id: id(20) });
    // The client row lock; empty = archived before the lock.
    queryRaw = vi.fn().mockResolvedValue([{ id: id(10) }]);
    const tx = {
      clientContact: {
        updateMany,
        create: contactCreate,
        update: contactUpdate,
        findFirst: contactFindFirst,
      },
      client: { findFirst: vi.fn().mockResolvedValue({ id: id(10) }) },
      $queryRaw: queryRaw,
    };
    const prisma = {
      client: { findFirst: vi.fn().mockResolvedValue({ id: id(10) }) },
      clientContact: { findFirst: contactFindFirst },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    service = new ClientContactsService(prisma);
  });

  it('clears the other primary contacts before adding a primary one', async () => {
    await service.create(BOSS, id(10), { name: 'Deepa', isPrimary: true });
    expect(updateMany).toHaveBeenCalledWith({
      where: { clientId: id(10), isPrimary: true, archivedAt: null },
      data: { isPrimary: false },
    });
    expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      contactCreate.mock.invocationCallOrder[0],
    );
  });

  it('locks the client row before it clears and writes, on create and update', async () => {
    await service.create(BOSS, id(10), { name: 'Deepa', isPrimary: true });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      updateMany.mock.invocationCallOrder[0],
    );
    await service.update(BOSS, id(10), id(20), { isPrimary: true });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
      updateMany.mock.invocationCallOrder[1],
    );
    expect(queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
      contactUpdate.mock.invocationCallOrder[0],
    );
  });

  it('leaves the primary alone for a non-primary contact', async () => {
    await service.create(BOSS, id(10), { name: 'Deepa' });
    expect(updateMany).not.toHaveBeenCalled();
    expect(contactCreate).toHaveBeenCalled();
  });

  it('a contact archived before the lock is a 404 and no primary is cleared', async () => {
    // Passes the check outside the transaction, is gone when read again under the lock.
    contactFindFirst
      .mockResolvedValueOnce({ id: id(20) })
      .mockResolvedValueOnce(null);
    await expect(
      service.update(BOSS, id(10), id(20), { isPrimary: true }),
    ).rejects.toThrow(NotFoundException);
    expect(updateMany).not.toHaveBeenCalled();
    expect(contactUpdate).not.toHaveBeenCalled();
  });

  it('a client archived before the lock is a 404 on create and update', async () => {
    queryRaw.mockResolvedValue([]);
    await expect(
      service.create(BOSS, id(10), { name: 'Deepa', isPrimary: true }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.update(BOSS, id(10), id(20), { isPrimary: true }),
    ).rejects.toThrow(NotFoundException);
    expect(updateMany).not.toHaveBeenCalled();
    expect(contactCreate).not.toHaveBeenCalled();
    expect(contactUpdate).not.toHaveBeenCalled();
  });
});

describe('ClientsService: the drop payout rule (T-2367)', () => {
  let clientFindFirst: ReturnType<typeof vi.fn>;
  let tx: {
    client: Record<string, ReturnType<typeof vi.fn>>;
    clientCommercialEdit: { createMany: ReturnType<typeof vi.fn> };
    clientApprovalChange: { create: ReturnType<typeof vi.fn> };
    clientChange: { create: ReturnType<typeof vi.fn> };
    onboardingOwnerChange: { create: ReturnType<typeof vi.fn> };
    clientCommercialSnapshot: Record<string, ReturnType<typeof vi.fn>>;
    $queryRaw: ReturnType<typeof vi.fn>;
  };
  let service: ClientsService;
  /** The fee columns `feeEditOf` compares: unchanged by a rule edit. */
  const FEES = {
    feePaise: null,
    sourcingFeePaise: null,
    sourcingFeeBasisPoints: null,
    feeCtcBasis: null,
    sourcingFeeCtcBasis: null,
  };
  const before = {
    serviceType: 'RECRUITMENT',
    feeModel: 'PER_JOINING',
    feePaise: null,
    sourcingFeePaise: null,
    sourcingFeeBasisPoints: null,
    sourcingFeeCtcBasis: null,
    feeCtcBasis: null,
    billingDays: null,
    creditDays: null,
    replacementDeadlineDays: null,
    replacementConditions: null,
    billingCycle: null,
    targetJoinings: null,
    dropPayoutRule: 'PRO_RATA',
  };

  beforeEach(() => {
    clientFindFirst = vi
      .fn()
      .mockResolvedValue({ id: id(10), managerId: id(5) });
    tx = {
      client: {
        create: vi
          .fn()
          .mockResolvedValue({ ...row, ...FEES, dropPayoutRule: 'PRO_RATA' }),
        update: vi
          .fn()
          .mockResolvedValue({ ...row, ...FEES, dropPayoutRule: 'ZERO' }),
        // The commercial read before the edit; the re-read of the whole row after the client went back to pending.
        findUniqueOrThrow: vi.fn((args: { select: Record<string, unknown> }) =>
          Promise.resolve(
            'manager' in args.select
              ? { ...row, ...FEES, dropPayoutRule: 'ZERO' }
              : before,
          ),
        ),
        // The client was approved: a commercial edit sends it back to pending (T-2052).
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      clientCommercialEdit: { createMany: vi.fn() },
      clientApprovalChange: {
        create: vi.fn().mockResolvedValue({ id: 'ap1' }),
      },
      clientChange: { create: vi.fn() },
      onboardingOwnerChange: { create: vi.fn() },
      clientCommercialSnapshot: {
        aggregate: vi.fn().mockResolvedValue({ _max: { version: null } }),
        create: vi.fn(),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ ...LOCKED, ...FEES }]),
    };
    const prisma = {
      customField: { findMany: vi.fn().mockResolvedValue([]) },
      client: { findFirst: clientFindFirst },
      user: { findFirst: vi.fn().mockResolvedValue({ id: MANAGER.id }) },
      $transaction: vi.fn((fn: unknown) =>
        typeof fn === 'function' ? fn(tx) : Promise.all(fn as unknown[]),
      ),
    } as unknown as PrismaService;
    service = new ClientsService(prisma, settings, noRevisions, noCovers);
  });

  it.each([MANAGER, BOSS])(
    'a %s change writes the rule, a before and after row, and sends the approved client back to pending',
    async (caller) => {
      await service.update(caller, id(10), { dropPayoutRule: 'ZERO' });
      expect(tx.client.update.mock.calls[0]?.[0].data).toMatchObject({
        dropPayoutRule: 'ZERO',
      });
      expect(tx.client.update.mock.calls[0]?.[0].select).toMatchObject({
        dropPayoutRule: true,
      });
      // The diff reads the rule before the edit.
      expect(
        tx.client.findUniqueOrThrow.mock.calls[0]?.[0].select,
      ).toMatchObject({ dropPayoutRule: true });
      expect(tx.client.updateMany).toHaveBeenCalledWith({
        where: { id: id(10), approvalStatus: 'APPROVED' },
        data: {
          approvalStatus: 'PENDING',
          approvalDecidedById: null,
          approvalDecidedAt: null,
          approvalReason: null,
        },
      });
      expect(tx.clientApprovalChange.create.mock.calls[0]?.[0].data).toEqual({
        clientId: id(10),
        fromStatus: 'APPROVED',
        toStatus: 'PENDING',
        reason: COMMERCIAL_CHANGE_APPROVAL_REASON,
        changedById: caller.id,
      });
      expect(tx.clientCommercialEdit.createMany).toHaveBeenCalledWith({
        data: [
          {
            clientId: id(10),
            field: 'dropPayoutRule',
            fromValue: 'PRO_RATA',
            toValue: 'ZERO',
            reason: null,
            changedById: caller.id,
            approvalChangeId: 'ap1',
          },
        ],
      });
    },
  );

  it('an unchanged rule writes no edit row and keeps the approval', async () => {
    tx.client.update.mockResolvedValueOnce({
      ...row,
      ...FEES,
      dropPayoutRule: 'PRO_RATA',
    });
    await service.update(BOSS, id(10), { dropPayoutRule: 'PRO_RATA' });
    expect(tx.clientCommercialEdit.createMany).not.toHaveBeenCalled();
    expect(tx.client.updateMany).not.toHaveBeenCalled();
  });

  it("a client outside the Manager's clients is a 404, and nothing is written", async () => {
    clientFindFirst.mockResolvedValueOnce(null);
    await expect(
      service.update(MANAGER, id(10), { dropPayoutRule: 'FULL' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(clientFindFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: id(10) }, { archivedAt: null }, { managerId: MANAGER.id }],
    });
    expect(tx.client.update).not.toHaveBeenCalled();
  });

  it('a new client without a rule leaves it to the column default (Pro rata); one sent is written', async () => {
    await service.create(MANAGER, { name: 'Deepa Textiles' });
    expect(
      tx.client.create.mock.calls[0]?.[0].data.dropPayoutRule,
    ).toBeUndefined();
    expect(tx.client.create.mock.calls[0]?.[0].select).toMatchObject({
      dropPayoutRule: true,
    });
    await service.create(MANAGER, {
      name: 'Deepa Textiles',
      dropPayoutRule: 'FULL',
    });
    expect(tx.client.create.mock.calls[1]?.[0].data.dropPayoutRule).toBe(
      'FULL',
    );
  });
});

describe('ClientsService: approval, history roles, starting terms and fee edits', () => {
  const CLIENT = id(10);
  const TL = { ...MANAGER, id: id(3), role: 'TL' as const };
  const RECRUITER = { ...MANAGER, id: id(4), role: 'RECRUITER' as const };
  const ACCOUNTS = { ...MANAGER, id: id(6), role: 'ACCOUNTS' as const };
  const q = (over: Record<string, unknown> = {}) =>
    ({ page: 1, pageSize: 20, ...over }) as never;

  const DUE = {
    approvalStatus: 'PENDING' as const,
    status: 'ON_HOLD' as const,
    managerId: id(5),
    contractStartsOn: new Date('2026-10-01T00:00:00Z'),
    contractEndsOn: null,
  };
  const FEE_COLUMNS = {
    feePaise: null as number | null,
    sourcingFeePaise: null as number | null,
    sourcingFeeBasisPoints: null,
    sourcingFeeCtcBasis: null,
    feeCtcBasis: null,
  };
  const COMMERCIAL_BEFORE = {
    serviceType: 'RECRUITMENT',
    feeModel: 'PER_JOINING',
    feePaise: null,
    sourcingFeePaise: null,
    sourcingFeeBasisPoints: null,
    sourcingFeeCtcBasis: null,
    feeCtcBasis: null,
    billingDays: null,
    creditDays: null,
    replacementDeadlineDays: null,
    replacementConditions: null,
    billingCycle: null,
    dropPayoutRule: 'PRO_RATA',
    targetJoinings: null,
  };
  const TERMS_ROW = {
    commercialModel: 'FLAT',
    feePaise: 800000,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    feeRules: null,
  };

  let tx: ReturnType<typeof makeTx>;
  let prisma: ReturnType<typeof makePrisma>;
  let revisions: {
    ensureBaseline: ReturnType<typeof vi.fn>;
    recordApprovedToday: ReturnType<typeof vi.fn>;
    cancelPending: ReturnType<typeof vi.fn>;
    inForce: ReturnType<typeof vi.fn>;
    createPending: ReturnType<typeof vi.fn>;
  };
  let service: ClientsService;
  let locked: Record<string, unknown>;
  let updated: Record<string, unknown>;

  /** The `data` of the first `client.update` of the edit under test. */
  const updateData = () =>
    (
      tx.client.update.mock.calls as unknown as {
        data: { feePaise?: number };
      }[][]
    )[0]?.[0]?.data ?? {};

  function makeTx() {
    return {
      client: {
        findFirst: vi.fn().mockResolvedValue(DUE),
        findUniqueOrThrow: vi.fn(
          (args: { select: Record<string, unknown> }) => {
            const keys = Object.keys(args.select);
            if (keys.includes('manager')) return Promise.resolve(updated);
            if (keys.includes('approvalStatus'))
              return Promise.resolve({ approvalStatus: 'PENDING' });
            if (keys.includes('serviceType'))
              return Promise.resolve(COMMERCIAL_BEFORE);
            return Promise.resolve(TERMS_ROW);
          },
        ),
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn(() => Promise.resolve(updated)),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      clientApprovalChange: {
        create: vi.fn().mockResolvedValue({ id: 'ap1' }),
        count: vi.fn().mockResolvedValue(1),
      },
      clientChange: { create: vi.fn() },
      clientLocation: { deleteMany: vi.fn(), createMany: vi.fn() },
      clientFeeEdit: { create: vi.fn() },
      clientCommercialEdit: { createMany: vi.fn() },
      onboardingOwnerChange: { create: vi.fn() },
      clientCommercialSnapshot: {
        aggregate: vi.fn().mockResolvedValue({ _max: { version: null } }),
        create: vi.fn(),
      },
      $queryRaw: vi.fn(() => Promise.resolve([locked])),
    };
  }

  function makePrisma() {
    return {
      customField: { findMany: vi.fn().mockResolvedValue([]) },
      client: {
        findFirst: vi.fn().mockResolvedValue({
          id: CLIENT,
          managerId: id(5),
          serviceType: 'RECRUITMENT',
        }),
      },
      user: { findFirst: vi.fn().mockResolvedValue({ id: BOSS.id }) },
      clientApprovalChange: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      clientFeeEdit: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      clientCommercialEdit: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn((fn: unknown) =>
        typeof fn === 'function' ? fn(tx) : Promise.all(fn as unknown[]),
      ),
    };
  }

  beforeEach(() => {
    locked = {
      ...LOCKED,
      ...FEE_COLUMNS,
      managerId: id(5),
      customFields: {},
    };
    updated = { ...row, ...FEE_COLUMNS, dropPayoutRule: 'PRO_RATA' };
    tx = makeTx();
    prisma = makePrisma();
    revisions = {
      ensureBaseline: vi.fn().mockResolvedValue(undefined),
      recordApprovedToday: vi.fn().mockResolvedValue(undefined),
      cancelPending: vi.fn().mockResolvedValue(undefined),
      inForce: vi.fn().mockResolvedValue(null),
      createPending: vi.fn().mockResolvedValue(undefined),
    };
    service = new ClientsService(
      prisma as unknown as PrismaService,
      settings,
      revisions as unknown as FeeRevisionsService,
      noCovers,
    );
  });

  describe('decideApproval', () => {
    it('is a 404 for a client outside the write scope, before anything is written', async () => {
      prisma.client.findFirst.mockResolvedValue(null);
      await expect(
        service.decideApproval(MANAGER, CLIENT, { decision: 'APPROVED' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.client.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [{ id: CLIENT }, { archivedAt: null }, clientWriteScope(MANAGER)],
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each([undefined, ''])(
      'a rejection with reason %j is a 400 and opens no transaction',
      async (reason) => {
        await expect(
          service.decideApproval(BOSS, CLIENT, {
            decision: 'REJECTED',
            reason,
          }),
        ).rejects.toThrow('Say why the client is rejected.');
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('is a 404 when the client is archived under the transaction', async () => {
      tx.client.findFirst.mockResolvedValue(null);
      await expect(
        service.decideApproval(BOSS, CLIENT, { decision: 'APPROVED' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.client.findFirst.mock.calls[0]?.[0].where).toEqual({
        id: CLIENT,
        archivedAt: null,
      });
      expect(tx.client.updateMany).not.toHaveBeenCalled();
    });

    it('locks the client row inside the transaction before reading it', async () => {
      await service.decideApproval(BOSS, CLIENT, { decision: 'APPROVED' });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.client.findFirst.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it('is a 404 when the lock finds the client gone', async () => {
      tx.$queryRaw.mockResolvedValue([]);
      await expect(
        service.decideApproval(BOSS, CLIENT, { decision: 'APPROVED' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.client.updateMany).not.toHaveBeenCalled();
    });

    it('a Manager whose client was reassigned before the lock gets a 409 and writes nothing', async () => {
      // `editable` saw id(5) as the manager; under the lock it is someone else.
      tx.client.findFirst.mockResolvedValue({ ...DUE, managerId: id(9) });
      await expect(
        service.decideApproval(MANAGER, CLIENT, { decision: 'APPROVED' }),
      ).rejects.toThrow(
        new ConflictException(
          'This client was changed by someone else. Reload and try again.',
        ),
      );
      expect(tx.client.updateMany).not.toHaveBeenCalled();
      expect(tx.clientApprovalChange.create).not.toHaveBeenCalled();
    });

    it('a Manager whose client stayed theirs decides it', async () => {
      tx.client.findFirst.mockResolvedValue({ ...DUE, managerId: id(5) });
      await service.decideApproval(MANAGER, CLIENT, { decision: 'APPROVED' });
      expect(tx.client.updateMany).toHaveBeenCalledTimes(1);
    });

    it('the Owner decides behind a reassignment', async () => {
      tx.client.findFirst.mockResolvedValue({ ...DUE, managerId: id(9) });
      await service.decideApproval(BOSS, CLIENT, { decision: 'APPROVED' });
      expect(tx.client.updateMany).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['APPROVED', 'This client is already approved.'],
      ['REJECTED', 'This client is already rejected.'],
    ] as const)(
      'deciding %s on a client already in that state is a 409',
      async (decision, message) => {
        tx.client.findFirst.mockResolvedValue({
          ...DUE,
          approvalStatus: decision,
        });
        await expect(
          service.decideApproval(BOSS, CLIENT, { decision, reason: 'x' }),
        ).rejects.toThrow(new ConflictException(message));
        expect(tx.client.updateMany).not.toHaveBeenCalled();
      },
    );

    it('a decision that lost the compare-and-set is a 409 and writes no trail row', async () => {
      tx.client.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.decideApproval(BOSS, CLIENT, { decision: 'APPROVED' }),
      ).rejects.toThrow(
        'This client was changed by someone else. Reload and try again.',
      );
      expect(tx.clientApprovalChange.create).not.toHaveBeenCalled();
      expect(tx.client.update).not.toHaveBeenCalled();
    });

    it('an approval keeps no reason and logs one trail row', async () => {
      tx.client.findFirst.mockResolvedValue({ ...DUE, status: 'ACTIVE' });
      await service.decideApproval(BOSS, CLIENT, {
        decision: 'APPROVED',
        reason: 'ok',
      });
      expect(tx.client.updateMany).toHaveBeenCalledWith({
        where: { id: CLIENT, archivedAt: null, approvalStatus: 'PENDING' },
        data: {
          approvalStatus: 'APPROVED',
          approvalDecidedById: BOSS.id,
          approvalDecidedAt: expect.any(Date),
          approvalReason: null,
        },
      });
      expect(tx.clientApprovalChange.create).toHaveBeenCalledWith({
        data: {
          clientId: CLIENT,
          fromStatus: 'PENDING',
          toStatus: 'APPROVED',
          reason: null,
          changedById: BOSS.id,
        },
      });
    });

    it('a rejection keeps its reason on the client and the trail', async () => {
      await service.decideApproval(BOSS, CLIENT, {
        decision: 'REJECTED',
        reason: 'Missing GST',
      });
      expect(tx.client.updateMany.mock.calls[0]?.[0].data).toMatchObject({
        approvalStatus: 'REJECTED',
        approvalReason: 'Missing GST',
      });
      expect(
        tx.clientApprovalChange.create.mock.calls[0]?.[0].data,
      ).toMatchObject({
        toStatus: 'REJECTED',
        reason: 'Missing GST',
      });
      expect(tx.client.update).not.toHaveBeenCalled();
    });

    it('the first approval of an On hold client activates it and logs the status change', async () => {
      await service.decideApproval(BOSS, CLIENT, { decision: 'APPROVED' });
      expect(tx.clientApprovalChange.count).toHaveBeenCalledWith({
        where: {
          clientId: CLIENT,
          OR: [{ toStatus: 'APPROVED' }, { fromStatus: 'APPROVED' }],
        },
      });
      expect(tx.client.update).toHaveBeenCalledWith({
        where: { id: CLIENT },
        data: { status: 'ACTIVE' },
      });
      expect(tx.clientChange.create).toHaveBeenCalledWith({
        data: {
          clientId: CLIENT,
          fromManagerId: id(5),
          toManagerId: id(5),
          fromStatus: 'ON_HOLD',
          toStatus: 'ACTIVE',
          fromContractStartsOn: DUE.contractStartsOn,
          toContractStartsOn: DUE.contractStartsOn,
          fromContractEndsOn: null,
          toContractEndsOn: null,
          changedById: BOSS.id,
        },
      });
    });

    it('a client approved before keeps its On hold status', async () => {
      tx.clientApprovalChange.count.mockResolvedValue(2);
      await service.decideApproval(BOSS, CLIENT, { decision: 'APPROVED' });
      expect(tx.client.update).not.toHaveBeenCalled();
      expect(tx.clientChange.create).not.toHaveBeenCalled();
    });

    it('an Active client is not touched and the history is not counted', async () => {
      tx.client.findFirst.mockResolvedValue({ ...DUE, status: 'ACTIVE' });
      await service.decideApproval(BOSS, CLIENT, { decision: 'APPROVED' });
      expect(tx.clientApprovalChange.count).not.toHaveBeenCalled();
      expect(tx.client.update).not.toHaveBeenCalled();
    });
  });

  describe('approvalChanges', () => {
    const trail = {
      id: 'a1',
      fromStatus: 'APPROVED',
      toStatus: 'PENDING',
      reason: 'Commercial terms changed. Approve the client again.',
      changedBy: { id: BOSS.id, name: 'Deepa' },
      createdAt: new Date('2026-12-01T05:00:00Z'),
      commercialEdits: [{ field: 'feePaise', fromValue: '1', toValue: '2' }],
    };

    it('is a 404 out of scope before the trail is read', async () => {
      prisma.client.findFirst.mockResolvedValue(null);
      await expect(
        service.approvalChanges(MANAGER, CLIENT, q()),
      ).rejects.toThrow('This client was not found.');
      expect(prisma.client.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [{ id: CLIENT }, clientScope(MANAGER)],
      });
      expect(prisma.clientApprovalChange.findMany).not.toHaveBeenCalled();
    });

    it.each([BOSS, ACCOUNTS, MANAGER])(
      'shows the commercial diff to %s',
      async (caller) => {
        prisma.clientApprovalChange.findMany.mockResolvedValue([trail]);
        prisma.clientApprovalChange.count.mockResolvedValue(1);
        const out = await service.approvalChanges(
          caller,
          CLIENT,
          q({ page: 2 }),
        );
        expect(out.items[0]?.changes).toEqual(trail.commercialEdits);
        expect(out.items[0]?.createdAt).toBe('2026-12-01T05:00:00.000Z');
        expect(out).toMatchObject({ total: 1, page: 2, pageSize: 20 });
        expect(prisma.clientApprovalChange.findMany).toHaveBeenLastCalledWith(
          expect.objectContaining({
            where: { clientId: CLIENT },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            skip: 20,
            take: 20,
          }),
        );
      },
    );

    it.each([TL, RECRUITER])(
      'hides the commercial diff from %s',
      async (caller) => {
        prisma.clientApprovalChange.findMany.mockResolvedValue([trail]);
        const out = await service.approvalChanges(caller, CLIENT, q());
        expect(out.items[0]?.changes).toEqual([]);
      },
    );
  });

  describe.each([
    [
      'feeEdits',
      'clientFeeEdit',
      'The fee history is for the Owner, Managers and Accounts.',
    ],
    [
      'commercialEdits',
      'clientCommercialEdit',
      'The commercial change log is for the Owner, Managers and Accounts.',
    ],
  ] as const)('%s', (method, delegate, forbidden) => {
    it.each([RECRUITER, TL])(
      'is a 403 for %s before any read',
      async (caller) => {
        await expect(service[method](caller, CLIENT, q())).rejects.toThrow(
          new ForbiddenException(forbidden),
        );
        expect(prisma.client.findFirst).not.toHaveBeenCalled();
      },
    );

    it('is a 404 for a client out of scope', async () => {
      prisma.client.findFirst.mockResolvedValue(null);
      await expect(
        service[method](ACCOUNTS, CLIENT, q()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma[delegate].findMany).not.toHaveBeenCalled();
    });

    it.each([BOSS, MANAGER, ACCOUNTS])(
      'pages newest first for %s with ISO dates',
      async (caller) => {
        prisma[delegate].findMany.mockResolvedValue([
          { id: 'e1', createdAt: new Date('2026-12-02T03:00:00Z') },
        ]);
        prisma[delegate].count.mockResolvedValue(21);
        const out = await service[method](caller, CLIENT, q({ page: 2 }));
        expect(out).toMatchObject({ total: 21, page: 2, pageSize: 20 });
        expect(out.items[0]?.createdAt).toBe('2026-12-02T03:00:00.000Z');
        expect(prisma[delegate].findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { clientId: CLIENT },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            skip: 20,
            take: 20,
          }),
        );
        expect(prisma[delegate].count).toHaveBeenCalledWith({
          where: { clientId: CLIENT },
        });
      },
    );
  });

  describe('create', () => {
    const create = (
      caller: typeof BOSS | typeof MANAGER,
      dto: Record<string, unknown>,
      imported = false,
    ) =>
      service.create(
        caller,
        { name: 'Deepa Textiles', ...dto } as never,
        undefined,
        imported,
      );

    it('refuses Active for a new client before any lookup', async () => {
      await expect(create(BOSS, { status: 'ACTIVE' })).rejects.toThrow(
        new ConflictException(CLIENT_NOT_APPROVED_MESSAGE),
      );
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('an imported client may be Active, starts approved and leaves one trail row', async () => {
      await create(BOSS, { status: 'ACTIVE' }, true);
      const data = tx.client.create.mock.calls[0]?.[0].data;
      expect(data).toMatchObject({
        approvalStatus: 'APPROVED',
        approvalDecidedById: BOSS.id,
        status: 'ACTIVE',
        agencyId: BOSS.agencyId,
        createdById: BOSS.id,
      });
      expect(tx.clientApprovalChange.create).toHaveBeenCalledWith({
        data: {
          clientId: row.id,
          fromStatus: 'PENDING',
          toStatus: 'APPROVED',
          reason: 'Imported from the old system, already working.',
          changedById: BOSS.id,
        },
      });
    });

    it('a Manager cannot set starting terms', async () => {
      await expect(
        create(MANAGER, { commercial: { model: 'FLAT', feePaise: 600000 } }),
      ).rejects.toThrow(
        new ForbiddenException(
          'Only the Owner can set commercial terms. Create the client without them.',
        ),
      );
      expect(tx.client.create).not.toHaveBeenCalled();
    });

    it('the Owner sets the fee once: a different bare fee is a 400', async () => {
      await expect(
        create(BOSS, {
          feePaise: 500000,
          commercial: { model: 'FLAT', feePaise: 600000 },
        }),
      ).rejects.toThrow('Set the fee in the commercial terms only, not twice.');
    });

    it('invalid starting terms and a model the service type refuses are 400s', async () => {
      await expect(
        create(BOSS, { commercial: { model: 'FLAT', feePaise: 0 } }),
      ).rejects.toThrow('Set a fee amount above zero.');
      const refusal = commercialModelRefusal('FLAT', 'PAYROLL_STAFFING');
      expect(refusal).toBeTruthy();
      await expect(
        create(BOSS, {
          serviceType: 'PAYROLL_STAFFING',
          commercial: { model: 'FLAT', feePaise: 600000 },
        }),
      ).rejects.toThrow(refusal as string);
      expect(tx.client.create).not.toHaveBeenCalled();
    });

    it('starting terms are written to the row, snapshotted and baselined', async () => {
      await create(BOSS, { commercial: { model: 'FLAT', feePaise: 600000 } });
      expect(tx.client.create.mock.calls[0]?.[0].data).toMatchObject({
        commercialModel: 'FLAT',
        feePaise: 600000,
        feeBasisPoints: null,
      });
      expect(tx.clientCommercialSnapshot.create).toHaveBeenCalledTimes(1);
      expect(revisions.ensureBaseline).toHaveBeenCalledWith(tx, row.id);
    });

    it('a recruitment client without terms is snapshotted but not baselined', async () => {
      await create(BOSS, {});
      expect(tx.clientCommercialSnapshot.create).toHaveBeenCalledTimes(1);
      expect(revisions.ensureBaseline).not.toHaveBeenCalled();
    });

    it('a Payroll Staffing client without terms holds the placeholder model and no snapshot', async () => {
      await create(BOSS, { serviceType: 'PAYROLL_STAFFING' });
      expect(tx.client.create.mock.calls[0]?.[0].data.commercialModel).toBe(
        'PER_HEAD',
      );
      expect(tx.clientCommercialSnapshot.create).not.toHaveBeenCalled();
      expect(revisions.ensureBaseline).not.toHaveBeenCalled();
    });

    it('a bare fee on a Payroll Staffing client without terms is a 400', async () => {
      await expect(
        create(BOSS, { serviceType: 'PAYROLL_STAFFING', feePaise: 500000 }),
      ).rejects.toThrow(
        'A Payroll Staffing fee is set in its commercial terms. Leave the fee empty, or set the commercial terms.',
      );
      expect(tx.client.create).not.toHaveBeenCalled();
    });

    it('a recruitment-only field on a Payroll Staffing client is a 400', async () => {
      await expect(
        create(BOSS, {
          serviceType: 'PAYROLL_STAFFING',
          replacementDeadlineDays: 30,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('a sourcing fee is an amount or a percentage, and a basis needs the percentage', async () => {
      await expect(
        create(BOSS, { sourcingFeePaise: 100, sourcingFeeBasisPoints: 100 }),
      ).rejects.toThrow(
        'Set the sourcing fee as an amount or a percentage, not both.',
      );
      await expect(
        create(BOSS, { sourcingFeeCtcBasis: 'MONTHLY_CTC' }),
      ).rejects.toThrow(
        'Set a percentage sourcing fee before choosing what it is a share of.',
      );
      expect(tx.client.create).not.toHaveBeenCalled();
    });

    it('the Both service type is a 400 while the setting is off', async () => {
      await expect(create(BOSS, { serviceType: 'BOTH' })).rejects.toThrow(
        'The Both services type is off. Ask the Owner to turn it on in Configuration.',
      );
    });

    it('logs the onboarding owner from none, only when one is named', async () => {
      await create(BOSS, {});
      expect(tx.onboardingOwnerChange.create).not.toHaveBeenCalled();
      tx.client.create.mockResolvedValueOnce({
        ...row,
        onboardingOwner: { id: id(7), name: 'Deepa' },
      });
      await create(BOSS, {});
      expect(tx.onboardingOwnerChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: BOSS.agencyId,
          clientId: row.id,
          toOwnerId: id(7),
          changedById: BOSS.id,
        },
      });
    });
  });

  describe('update', () => {
    it('a Manager fee change waits as a pending revision and the column is not written', async () => {
      locked.feePaise = 800000;
      updated.feePaise = 800000;
      await service.update(MANAGER, CLIENT, { feePaise: 900000 } as never);
      expect(updateData().feePaise).toBeUndefined();
      expect(revisions.ensureBaseline).not.toHaveBeenCalled();
      expect(revisions.createPending).toHaveBeenCalledWith(
        tx,
        MANAGER,
        CLIENT,
        { ...TERMS_ROW_TERMS(), feePaise: 900000 },
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        'Asked on the client record.',
      );
      expect(revisions.recordApprovedToday).not.toHaveBeenCalled();
    });

    it('a Manager fee request with invalid terms is a 400 and asks for nothing', async () => {
      locked.feePaise = 800000;
      updated.feePaise = 800000;
      await expect(
        service.update(MANAGER, CLIENT, { feePaise: 0 } as never),
      ).rejects.toThrow('Set a fee amount above zero.');
      expect(revisions.createPending).not.toHaveBeenCalled();
    });

    it('a Manager who sends the fee already stored asks for nothing', async () => {
      locked.feePaise = 800000;
      updated.feePaise = 800000;
      await service.update(MANAGER, CLIENT, { feePaise: 800000 } as never);
      expect(revisions.createPending).not.toHaveBeenCalled();
      expect(revisions.ensureBaseline).toHaveBeenCalledWith(tx, CLIENT);
    });

    it('prefers the terms in force today over the stored row when a Manager asks', async () => {
      locked.feePaise = 800000;
      revisions.inForce.mockResolvedValue({
        terms: { ...TERMS_ROW_TERMS(), feePaise: 850000 },
      });
      await service.update(MANAGER, CLIENT, { feePaise: 900000 } as never);
      expect(revisions.createPending.mock.calls[0]?.[3]).toEqual({
        ...TERMS_ROW_TERMS(),
        feePaise: 900000,
      });
    });

    it('an Owner fee change writes the baseline first, then a snapshot, cancels the waiting request and records today', async () => {
      locked.feePaise = 800000;
      updated.feePaise = 900000;
      await service.update(BOSS, CLIENT, { feePaise: 900000 } as never);
      expect(updateData().feePaise).toBe(900000);
      expect(revisions.ensureBaseline.mock.invocationCallOrder[0]).toBeLessThan(
        tx.client.update.mock.invocationCallOrder[0] ?? 0,
      );
      expect(tx.clientCommercialSnapshot.create).toHaveBeenCalledTimes(1);
      expect(revisions.cancelPending).toHaveBeenCalledWith(
        tx,
        BOSS,
        CLIENT,
        "Replaced by the Owner's change on the client record.",
      );
      expect(revisions.recordApprovedToday).toHaveBeenCalledWith(
        tx,
        CLIENT,
        TERMS_ROW_TERMS(),
        BOSS,
        'Changed on the client record.',
      );
    });

    it('an Owner who sends the stored fee writes no snapshot and cancels nothing', async () => {
      locked.feePaise = 800000;
      updated.feePaise = 800000;
      await service.update(BOSS, CLIENT, { feePaise: 800000 } as never);
      expect(tx.clientCommercialSnapshot.create).not.toHaveBeenCalled();
      expect(revisions.cancelPending).not.toHaveBeenCalled();
    });

    it('replaces the locations as a whole, and leaves them when none are sent', async () => {
      await service.update(BOSS, CLIENT, {
        locations: [
          { city: 'Pune' },
          { city: 'Nashik', state: 'MH', address: null },
        ],
      } as never);
      expect(tx.clientLocation.deleteMany).toHaveBeenCalledWith({
        where: { clientId: CLIENT },
      });
      expect(tx.clientLocation.createMany).toHaveBeenCalledWith({
        data: [
          { clientId: CLIENT, city: 'Pune', state: null, address: null },
          { clientId: CLIENT, city: 'Nashik', state: 'MH', address: null },
        ],
      });
      tx.clientLocation.deleteMany.mockClear();
      await service.update(BOSS, CLIENT, { industry: 'IT' } as never);
      expect(tx.clientLocation.deleteMany).not.toHaveBeenCalled();
    });

    it('an unapproved client cannot be made Active', async () => {
      locked.status = 'ON_HOLD';
      await expect(
        service.update(BOSS, CLIENT, { status: 'ACTIVE' } as never),
      ).rejects.toThrow(new ConflictException(CLIENT_NOT_APPROVED_MESSAGE));
      expect(tx.client.update).not.toHaveBeenCalled();
    });

    it('re-reads the whole client when a commercial edit sent it back to pending', async () => {
      const reread = { ...updated, name: 'Re-read' };
      tx.client.findUniqueOrThrow.mockImplementation(
        (args: { select: Record<string, unknown> }) =>
          Promise.resolve(
            'manager' in args.select
              ? reread
              : 'serviceType' in args.select
                ? { ...COMMERCIAL_BEFORE, dropPayoutRule: 'ZERO' }
                : TERMS_ROW,
          ),
      );
      tx.client.updateMany.mockResolvedValue({ count: 1 });
      tx.clientApprovalChange.create.mockResolvedValue({ id: 'ap9' });
      const out = await service.update(BOSS, CLIENT, {
        dropPayoutRule: 'PRO_RATA',
      } as never);
      expect(out.name).toBe('Re-read');
    });

    it('logs an onboarding owner change only when the owner moved', async () => {
      locked.onboardingOwnerId = id(8);
      updated.onboardingOwner = { id: id(9), name: 'Deepa' };
      await service.update(BOSS, CLIENT, { industry: 'IT' } as never);
      expect(tx.onboardingOwnerChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: BOSS.agencyId,
          clientId: CLIENT,
          fromOwnerId: id(8),
          toOwnerId: id(9),
          changedById: BOSS.id,
        },
      });
      tx.onboardingOwnerChange.create.mockClear();
      updated.onboardingOwner = { id: id(8), name: 'Deepa' };
      await service.update(BOSS, CLIENT, { industry: 'IT' } as never);
      expect(tx.onboardingOwnerChange.create).not.toHaveBeenCalled();
    });

    it('logs a cleared onboarding owner as null', async () => {
      locked.onboardingOwnerId = id(8);
      updated.onboardingOwner = null;
      await service.update(BOSS, CLIENT, { industry: 'IT' } as never);
      expect(
        tx.onboardingOwnerChange.create.mock.calls[0]?.[0].data,
      ).toMatchObject({
        fromOwnerId: id(8),
        toOwnerId: null,
      });
    });

    it('writes a fee-edit row with the reason only when a sourcing fee changed', async () => {
      await service.update(BOSS, CLIENT, { industry: 'IT' } as never);
      expect(tx.clientFeeEdit.create).not.toHaveBeenCalled();
      updated.sourcingFeePaise = 100000;
      await service.update(BOSS, CLIENT, {
        sourcingFeePaise: 100000,
        feeChangeReason: 'Renegotiated',
      } as never);
      expect(tx.clientFeeEdit.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          clientId: CLIENT,
          fromSourcingFeePaise: null,
          toSourcingFeePaise: 100000,
          reason: 'Renegotiated',
          changedById: BOSS.id,
        }),
      });
      updated.sourcingFeePaise = 200000;
      locked.sourcingFeePaise = 100000;
      await service.update(BOSS, CLIENT, { sourcingFeePaise: 200000 } as never);
      expect(tx.clientFeeEdit.create.mock.calls[1]?.[0].data.reason).toBeNull();
    });

    it('checks a new manager only when it differs from the current one', async () => {
      await service.update(BOSS, CLIENT, { managerId: id(5) } as never);
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.update(BOSS, CLIENT, { managerId: id(9) } as never),
      ).rejects.toThrow(
        'Choose an active manager or the Owner to run this client.',
      );
      expect(prisma.user.findFirst.mock.calls[0]?.[0].where).toEqual({
        id: id(9),
        agencyId: BOSS.agencyId,
        role: { in: [...MANAGEMENT_ROLES] },
        archivedAt: null,
      });
    });

    it('the Both service type is a 400 while off, but an existing Both client saves unchanged', async () => {
      await expect(
        service.update(BOSS, CLIENT, { serviceType: 'BOTH' } as never),
      ).rejects.toThrow('The Both services type is off.');
      prisma.client.findFirst.mockResolvedValue({
        id: CLIENT,
        managerId: id(5),
        serviceType: 'BOTH',
      });
      tx.client.findUniqueOrThrow.mockImplementation(
        (args: { select: Record<string, unknown> }) =>
          Promise.resolve(
            'manager' in args.select
              ? updated
              : 'serviceType' in args.select
                ? { ...COMMERCIAL_BEFORE, serviceType: 'BOTH' }
                : TERMS_ROW,
          ),
      );
      await expect(
        service.update(BOSS, CLIENT, { serviceType: 'BOTH' } as never),
      ).resolves.toBeDefined();
    });
  });

  describe('archive', () => {
    it('re-checks the write scope and a second archive is a 404', async () => {
      prisma.client.findFirst.mockResolvedValue(null);
      await expect(service.archive(MANAGER, CLIENT)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.client.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [{ id: CLIENT }, { archivedAt: null }, clientWriteScope(MANAGER)],
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('gap cases (r2-05)', () => {
    /** Reads of the commercial columns before the edit, with the given overrides, for `update`. */
    const commercialBefore = (over: Record<string, unknown>) =>
      tx.client.findUniqueOrThrow.mockImplementation(
        (args: { select: Record<string, unknown> }) =>
          Promise.resolve(
            'manager' in args.select
              ? updated
              : 'approvalStatus' in args.select
                ? { approvalStatus: 'PENDING' }
                : 'serviceType' in args.select
                  ? { ...COMMERCIAL_BEFORE, ...over }
                  : TERMS_ROW,
          ),
      );
    const bothSetting = (on: boolean) =>
      ({
        get: vi.fn((key: AppSettingKey) =>
          Promise.resolve(
            key === 'clients.allowBothServiceType'
              ? on
              : APP_SETTINGS[key].default,
          ),
        ),
      }) as unknown as AppSettingsService;
    const withSettings = (s: AppSettingsService) =>
      new ClientsService(
        prisma as unknown as PrismaService,
        s,
        revisions as unknown as FeeRevisionsService,
        noCovers,
      );

    describe('list filters', () => {
      let findMany: ReturnType<typeof vi.fn>;
      let count: ReturnType<typeof vi.fn>;
      beforeEach(() => {
        findMany = vi.fn().mockResolvedValue([]);
        count = vi.fn().mockResolvedValue(0);
        Object.assign(prisma.client, { findMany, count });
      });
      const firstWhere = () => {
        const [[arg]] = findMany.mock.calls as unknown as [
          [{ where: { AND: Record<string, unknown>[] } }],
        ];
        return arg.where;
      };
      const andOf = () => firstWhere().AND;

      it('always applies the scope and hides archived clients, and counts with the same where', async () => {
        await service.list(MANAGER, q({ sort: 'name' }));
        expect(andOf()).toEqual([clientScope(MANAGER), { archivedAt: null }]);
        expect(count).toHaveBeenCalledWith({ where: firstWhere() });
      });

      it('filters by approval status, service type, status and manager', async () => {
        await service.list(
          BOSS,
          q({
            sort: 'name',
            approvalStatus: 'PENDING',
            serviceType: 'PAYROLL_STAFFING',
            status: 'ON_HOLD',
            managerId: id(5),
          }),
        );
        expect(andOf()).toEqual(
          expect.arrayContaining([
            { status: 'ON_HOLD' },
            { approvalStatus: 'PENDING' },
            { serviceType: 'PAYROLL_STAFFING' },
            { managerId: id(5) },
          ]),
        );
      });

      it('filters by the fee revisions the caller may decide: the Owner any pending, a Manager not their own', async () => {
        await service.list(BOSS, q({ sort: 'name', feeRevision: 'PENDING' }));
        expect(andOf()).toContainEqual({
          feeRevisions: { some: decidablePendingRevision(BOSS) },
        });
        expect(decidablePendingRevision(BOSS)).toEqual({
          AND: [{ status: 'PENDING' }, {}],
        });
        findMany.mockClear();
        await service.list(
          MANAGER,
          q({ sort: 'name', feeRevision: 'PENDING' }),
        );
        expect(andOf()).toContainEqual({
          feeRevisions: { some: decidablePendingRevision(MANAGER) },
        });
        expect(decidablePendingRevision(MANAGER)).toEqual({
          AND: [{ status: 'PENDING' }, { requestedById: { not: MANAGER.id } }],
        });
      });

      it('adds no revision filter when feeRevision is not asked', async () => {
        await service.list(BOSS, q({ sort: 'name' }));
        expect(JSON.stringify(andOf())).not.toContain('feeRevisions');
      });

      it('shows no fee model for a Payroll Staffing client, and keeps it for a recruitment client', async () => {
        findMany.mockResolvedValue([
          { ...row, serviceType: 'PAYROLL_STAFFING', feeModel: 'PER_JOINING' },
          { ...row, id: id(11), serviceType: 'RECRUITMENT' },
        ]);
        count.mockResolvedValue(2);
        const res = await service.list(BOSS, q({ sort: 'name' }));
        expect(res.items.map((i) => i.feeModel)).toEqual([null, 'PER_JOINING']);
        expect(res.total).toBe(2);
      });

      it('returns no items and the real total for a page past the end', async () => {
        count.mockResolvedValue(42);
        await expect(
          service.list(BOSS, q({ sort: 'name', page: 9 })),
        ).resolves.toMatchObject({ items: [], total: 42, page: 9 });
        expect(findMany.mock.calls[0]?.[0]).toMatchObject({
          skip: 160,
          take: 20,
        });
      });
    });

    describe('create', () => {
      const create = (
        caller: typeof BOSS | typeof MANAGER,
        dto: Record<string, unknown>,
      ) => service.create(caller, { name: 'Deepa Textiles', ...dto } as never);

      it('gives a Payroll Staffing client without terms the payroll placeholder model and no snapshot or baseline', async () => {
        await create(BOSS, { serviceType: 'PAYROLL_STAFFING' });
        const data = tx.client.create.mock.calls[0]?.[0].data;
        expect(data.commercialModel).toBe('PER_HEAD');
        expect(data.feePaise).toBeUndefined();
        expect(tx.clientCommercialSnapshot.create).not.toHaveBeenCalled();
        expect(revisions.ensureBaseline).not.toHaveBeenCalled();
      });

      it('refuses a bare fee on a Payroll Staffing client without terms and writes nothing', async () => {
        await expect(
          create(BOSS, { serviceType: 'PAYROLL_STAFFING', feePaise: 100 }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(tx.client.create).not.toHaveBeenCalled();
      });

      it('writes the starting terms, a snapshot and the baseline revision for a recruitment client with terms', async () => {
        await create(BOSS, {
          commercial: { model: 'FLAT', feePaise: 500000 },
        });
        const data = tx.client.create.mock.calls[0]?.[0].data;
        expect(data).toMatchObject({
          commercialModel: 'FLAT',
          feePaise: 500000,
        });
        expect(tx.clientCommercialSnapshot.create).toHaveBeenCalledTimes(1);
        expect(revisions.ensureBaseline).toHaveBeenCalledWith(tx, row.id);
      });

      it('writes the locations only when the list is not empty', async () => {
        await create(BOSS, { locations: [{ city: 'Pune' }] });
        expect(tx.client.create.mock.calls[0]?.[0].data.locations).toEqual({
          create: [{ city: 'Pune', state: null, address: null }],
        });
        tx.client.create.mockClear();
        await create(BOSS, { locations: [] });
        expect(
          tx.client.create.mock.calls[0]?.[0].data.locations,
        ).toBeUndefined();
      });

      it('refuses a sourcing fee as an amount and a percentage, and a basis without a percentage, writing nothing', async () => {
        await expect(
          create(BOSS, { sourcingFeePaise: 100, sourcingFeeBasisPoints: 500 }),
        ).rejects.toThrow(
          'Set the sourcing fee as an amount or a percentage, not both.',
        );
        await expect(
          create(BOSS, {
            sourcingFeeCtcBasis: 'ANNUAL_CTC',
            sourcingFeeBasisPoints: null,
          }),
        ).rejects.toThrow(
          'Set a percentage sourcing fee before choosing what it is a share of.',
        );
        expect(tx.client.create).not.toHaveBeenCalled();
      });

      it('creates a Both client when the setting is on, and refuses it with nothing written when off', async () => {
        await withSettings(bothSetting(true)).create(BOSS, {
          name: 'Deepa Textiles',
          serviceType: 'BOTH',
        } as never);
        expect(tx.client.create).toHaveBeenCalledTimes(1);
        tx.client.create.mockClear();
        await expect(
          withSettings(bothSetting(false)).create(BOSS, {
            name: 'Deepa Textiles',
            serviceType: 'BOTH',
          } as never),
        ).rejects.toThrow(
          'The Both services type is off. Ask the Owner to turn it on in Configuration.',
        );
        expect(tx.client.create).not.toHaveBeenCalled();
      });

      it('reads the Both setting of the caller agency', async () => {
        const s = bothSetting(true);
        await withSettings(s).create(BOSS, {
          name: 'Deepa Textiles',
          serviceType: 'BOTH',
        } as never);
        expect(s.get).toHaveBeenCalledWith(
          'clients.allowBothServiceType',
          BOSS.agencyId,
        );
      });

      it('does not read the setting for another service type', async () => {
        const s = bothSetting(false);
        await withSettings(s).create(BOSS, {
          name: 'Deepa Textiles',
          serviceType: 'RECRUITMENT',
        } as never);
        expect(s.get).not.toHaveBeenCalledWith(
          'clients.allowBothServiceType',
          expect.anything(),
        );
      });
    });

    describe('update to Active', () => {
      const approvalLookups = () =>
        (
          tx.client.findUniqueOrThrow.mock.calls as unknown as {
            select: object;
          }[][]
        ).filter((c) => 'approvalStatus' in (c[0]?.select ?? {}));
      const withApproval = (approvalStatus: string) =>
        tx.client.findUniqueOrThrow.mockImplementation(
          (args: { select: Record<string, unknown> }) =>
            Promise.resolve(
              'manager' in args.select
                ? updated
                : 'approvalStatus' in args.select
                  ? { approvalStatus }
                  : 'serviceType' in args.select
                    ? COMMERCIAL_BEFORE
                    : TERMS_ROW,
            ),
        );

      it('refuses Active for a client that is not approved, and writes nothing', async () => {
        locked.status = 'ON_HOLD';
        for (const status of ['PENDING', 'REJECTED']) {
          withApproval(status);
          await expect(
            service.update(BOSS, CLIENT, { status: 'ACTIVE' } as never),
          ).rejects.toThrow(new ConflictException(CLIENT_NOT_APPROVED_MESSAGE));
        }
        expect(tx.client.update).not.toHaveBeenCalled();
      });

      it('allows Active once the client is approved', async () => {
        locked.status = 'ON_HOLD';
        withApproval('APPROVED');
        await service.update(BOSS, CLIENT, { status: 'ACTIVE' } as never);
        expect(tx.client.update).toHaveBeenCalledTimes(1);
        expect(updateData()).toMatchObject({ status: 'ACTIVE' });
      });

      it('does not look the approval up for a client that is already Active', async () => {
        locked.status = 'ACTIVE';
        await service.update(BOSS, CLIENT, { status: 'ACTIVE' } as never);
        expect(approvalLookups()).toHaveLength(0);
      });
    });

    describe('update', () => {
      it('turns the Both type on when the setting is on, from a non-Both client', async () => {
        await withSettings(bothSetting(true)).update(BOSS, CLIENT, {
          serviceType: 'BOTH',
        } as never);
        expect(tx.client.update).toHaveBeenCalledTimes(1);
      });

      it('does not read the setting for a client already on Both', async () => {
        prisma.client.findFirst.mockResolvedValue({
          id: CLIENT,
          managerId: id(5),
          serviceType: 'BOTH',
        });
        commercialBefore({ serviceType: 'BOTH' });
        const s = bothSetting(false);
        await withSettings(s).update(BOSS, CLIENT, {
          serviceType: 'BOTH',
        } as never);
        expect(s.get).not.toHaveBeenCalledWith(
          'clients.allowBothServiceType',
          expect.anything(),
        );
      });

      it('checks the stored recruitment fields a move to Payroll Staffing leaves in place', async () => {
        const cases: [string, Record<string, unknown>][] = [
          ['targetJoinings', { targetJoinings: 4 }],
          ['replacementDeadlineDays', { replacementDeadlineDays: 30 }],
          [
            'replacementConditions',
            { replacementConditions: 'Free replacement' },
          ],
        ];
        for (const [field, stored] of cases) {
          commercialBefore(stored);
          tx.client.update.mockClear();
          await expect(
            service.update(BOSS, CLIENT, {
              serviceType: 'PAYROLL_STAFFING',
            } as never),
          ).rejects.toThrow(
            new BadRequestException(
              clientFieldRefusal(field as 'targetJoinings'),
            ),
          );
          expect(tx.client.update).not.toHaveBeenCalled();
        }
      });

      it('lets the body clear the stored recruitment fields in the same move to Payroll Staffing', async () => {
        commercialBefore({
          targetJoinings: 4,
          replacementDeadlineDays: 30,
          replacementConditions: 'Free replacement',
        });
        await service.update(BOSS, CLIENT, {
          serviceType: 'PAYROLL_STAFFING',
          targetJoinings: null,
          replacementDeadlineDays: null,
          replacementConditions: null,
        } as never);
        expect(tx.client.update).toHaveBeenCalledTimes(1);
      });

      it('does not trip on stored recruitment values in an unrelated edit of a client already on Payroll Staffing', async () => {
        commercialBefore({
          serviceType: 'PAYROLL_STAFFING',
          targetJoinings: 4,
        });
        await service.update(BOSS, CLIENT, { name: 'Deepa Textiles' } as never);
        expect(tx.client.update).toHaveBeenCalledTimes(1);
      });

      it('refuses a recruitment-only value in the body of a Payroll Staffing client', async () => {
        commercialBefore({ serviceType: 'PAYROLL_STAFFING' });
        await expect(
          service.update(BOSS, CLIENT, { targetJoinings: 3 } as never),
        ).rejects.toThrow(clientFieldRefusal('targetJoinings'));
      });

      it('checks a sent sourcing fee against the stored other kind, and lets a send clear the stored one', async () => {
        locked.sourcingFeePaise = 100000;
        await expect(
          service.update(BOSS, CLIENT, {
            sourcingFeeBasisPoints: 500,
          } as never),
        ).rejects.toThrow(
          'Set the sourcing fee as an amount or a percentage, not both.',
        );
        expect(tx.client.update).not.toHaveBeenCalled();
        await service.update(BOSS, CLIENT, {
          sourcingFeePaise: null,
          sourcingFeeBasisPoints: 500,
        } as never);
        expect(tx.client.update).toHaveBeenCalledTimes(1);
      });

      it('checks the stored basis when the percentage is cleared, and a sent basis against the stored percentage', async () => {
        locked.sourcingFeeBasisPoints = 500;
        locked.sourcingFeeCtcBasis = 'ANNUAL_CTC';
        await expect(
          service.update(BOSS, CLIENT, {
            sourcingFeeBasisPoints: null,
          } as never),
        ).rejects.toThrow(
          'Set a percentage sourcing fee before choosing what it is a share of.',
        );
        tx.client.update.mockClear();
        locked.sourcingFeeBasisPoints = null;
        locked.sourcingFeeCtcBasis = null;
        await expect(
          service.update(BOSS, CLIENT, {
            sourcingFeeCtcBasis: 'ANNUAL_CTC',
          } as never),
        ).rejects.toThrow(
          'Set a percentage sourcing fee before choosing what it is a share of.',
        );
        expect(tx.client.update).not.toHaveBeenCalled();
      });
    });
  });

  describe('fee columns by role and caller transactions (r2-05)', () => {
    const WITH_FEES = {
      ...row,
      feePaise: 350050,
      sourcingFeePaise: 100000,
      sourcingFeeBasisPoints: 500,
      sourcingFeeCtcBasis: 'ANNUAL_CTC',
      feeCtcBasis: 'ANNUAL_CTC',
    };
    const FEE_KEYS = [
      'feePaise',
      'sourcingFeePaise',
      'sourcingFeeBasisPoints',
      'sourcingFeeCtcBasis',
      'feeCtcBasis',
    ] as const;
    const feesOf = (item: Record<string, unknown>) =>
      Object.fromEntries(FEE_KEYS.map((k) => [k, item[k]]));

    beforeEach(() => {
      Object.assign(prisma.client, {
        findMany: vi.fn().mockResolvedValue([WITH_FEES]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(WITH_FEES),
      });
    });

    it.each([
      ['the Owner', BOSS],
      ['a Manager', MANAGER],
      ['Accounts', ACCOUNTS],
    ])(
      '%s reads every fee column in a list and on one client',
      async (_n, caller) => {
        const page = await service.list(caller, q({ sort: 'name' }));
        expect(feesOf(page.items[0] as never)).toEqual({
          feePaise: 350050,
          sourcingFeePaise: 100000,
          sourcingFeeBasisPoints: 500,
          sourcingFeeCtcBasis: 'ANNUAL_CTC',
          feeCtcBasis: 'ANNUAL_CTC',
        });
        const one = await service.findOne(caller, row.id);
        expect(one.feePaise).toBe(350050);
        expect(one.sourcingFeeBasisPoints).toBe(500);
      },
    );

    it.each([
      ['a TL', TL],
      ['a Recruiter', RECRUITER],
    ])(
      '%s gets every fee column as null in a list and on one client',
      async (_n, caller) => {
        const nulls = {
          feePaise: null,
          sourcingFeePaise: null,
          sourcingFeeBasisPoints: null,
          sourcingFeeCtcBasis: null,
          feeCtcBasis: null,
        };
        const page = await service.list(caller, q({ sort: 'name' }));
        expect(feesOf(page.items[0] as never)).toEqual(nulls);
        const one = await service.findOne(caller, row.id);
        expect(feesOf(one as never)).toEqual(nulls);
      },
    );

    it('create with the caller transaction writes into it and opens none', async () => {
      const db = {
        ...makeTx(),
        customField: { findMany: vi.fn().mockResolvedValue([]) },
      };
      const out = await service
        .create(
          BOSS,
          { name: 'Deepa Textiles', customFields: { x: 1 } } as never,
          db as never,
        )
        .catch((e: unknown) => e);
      // The custom value `x` names no live field of the agency, so it is refused, read through the caller's client.
      expect(out).toBeInstanceOf(BadRequestException);
      expect(db.customField.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(db.client.create).not.toHaveBeenCalled();

      await service.create(
        BOSS,
        { name: 'Deepa Textiles' } as never,
        db as never,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(db.client.create).toHaveBeenCalledTimes(1);
      expect(db.clientChange.create).toHaveBeenCalledTimes(1);
      expect(tx.client.create).not.toHaveBeenCalled();
    });

    it('create keeps an explicit non-Active status and defaults a missing one to On hold', async () => {
      await service.create(BOSS, {
        name: 'Deepa Textiles',
        status: 'INACTIVE',
      } as never);
      expect(tx.client.create.mock.calls[0]?.[0].data).toMatchObject({
        status: 'INACTIVE',
        approvalStatus: 'PENDING',
      });
      await service.create(BOSS, { name: 'Deepa Textiles' } as never);
      expect(tx.client.create.mock.calls[1]?.[0].data).toMatchObject({
        status: 'ON_HOLD',
        approvalStatus: 'PENDING',
      });
    });

    it('update writes a null reason on the fee edit and the commercial edit when the reason is empty', async () => {
      updated.sourcingFeePaise = 100000;
      updated.dropPayoutRule = 'ZERO';
      await service.update(BOSS, CLIENT, {
        sourcingFeePaise: 100000,
        dropPayoutRule: 'ZERO',
        feeChangeReason: '',
      } as never);
      expect(tx.clientFeeEdit.create.mock.calls[0]?.[0].data.reason).toBeNull();
      expect(
        tx.clientCommercialEdit.createMany.mock.calls[0]?.[0].data[0].reason,
      ).toBeNull();
    });

    it('update keeps a given reason on both edit rows', async () => {
      updated.sourcingFeePaise = 100000;
      updated.dropPayoutRule = 'ZERO';
      await service.update(BOSS, CLIENT, {
        sourcingFeePaise: 100000,
        dropPayoutRule: 'ZERO',
        feeChangeReason: 'Renegotiated',
      } as never);
      expect(tx.clientFeeEdit.create.mock.calls[0]?.[0].data.reason).toBe(
        'Renegotiated',
      );
      expect(
        tx.clientCommercialEdit.createMany.mock.calls[0]?.[0].data[0].reason,
      ).toBe('Renegotiated');
    });
  });

  /** The terms `TERMS_ROW` reads back as. */
  function TERMS_ROW_TERMS() {
    return {
      model: 'FLAT',
      feePaise: 800000,
      feeBasisPoints: null,
      minFeePaise: null,
      feeBase: null,
      slabs: [],
      milestones: [],
    };
  }
});
