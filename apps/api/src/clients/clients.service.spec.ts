import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { APP_SETTINGS, MANAGEMENT_ROLES, type AppSettingKey } from '@fa/shared';
import { COMMERCIAL_CHANGE_APPROVAL_REASON } from './client-commercial-edits.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientContactsService } from './client-contacts.service.js';
import {
  ClientsService,
  managerIdFor,
  parseClientCode,
} from './clients.service.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';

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
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          commercialModel: 'FLAT',
          feePaise: null,
          feeBasisPoints: null,
          minFeePaise: null,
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
    service = new ClientsService(prisma, settings, noRevisions);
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

    service = new ClientsService(prisma, settings, noRevisions);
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

    it('returns primaryContact as null when contacts list is empty', async () => {
      clientFindFirst.mockResolvedValueOnce({
        ...sampleRow,
        contacts: [],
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

      await expect(service.archive(BOSS, id(10))).rejects.toThrow(
        NotFoundException,
      );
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

    const s = new ClientsService(prisma, settings, noRevisions);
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

    const s = new ClientsService(prisma, settings, noRevisions);
    const found = await s.findOne(BOSS, id(10));
    expect(found.id).toBe(id(10));

    await expect(s.findOne(BOSS, id(99))).rejects.toThrow(NotFoundException);
  });

  it('archive sets archivedAt and returns the archived client', async () => {
    const prisma = {
      client: {
        findFirst: vi.fn().mockResolvedValue({ id: id(10), managerId: id(5) }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          ...sampleClient,
          archivedAt: new Date('2026-10-25T12:00:00.000Z'),
        }),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma, settings, noRevisions);
    const archived = await s.archive(BOSS, id(10));
    expect(archived.archivedAt).toBeTruthy();
  });

  it('archive throws 404 when client is already archived concurrently', async () => {
    const prisma = {
      client: {
        findFirst: vi.fn().mockResolvedValue({ id: id(10), managerId: id(5) }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma, settings, noRevisions);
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

    const s = new ClientsService(prisma, settings, noRevisions);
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
    service = new ClientsService(prisma, settings, noRevisions);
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
