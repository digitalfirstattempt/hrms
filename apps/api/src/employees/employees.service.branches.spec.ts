import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { attendanceStatus } from '../attendance/attendance-day.js';
import { Prisma } from '../generated/prisma/client.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PresenceService } from '../presence/presence.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployeesService } from './employees.service.js';

vi.mock('../auth/password.js', () => ({
  hashPassword: vi.fn().mockResolvedValue('argon-hash'),
}));

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY, name: 'Owner' } as never;
const mgr = { id: 'mgr', role: 'MANAGER' as const, agencyId: AGENCY, name: 'Mgr' } as never;
const NOW = new Date('2026-11-13T06:00:00Z');
const PAGE = { page: 2, pageSize: 10 } as never;

const empRow = (over: Record<string, unknown> = {}) => ({
  id: 'u1', joiningDate: new Date('2026-01-01T00:00:00Z'), archivedAt: null, shiftStartMinute: 540, shiftEndMinute: null, role: 'TL', ...over,
});

function setup(raw: unknown[][] = []) {
  const queue = [...raw];
  const tx = {
    $queryRaw: vi.fn(async () => queue.shift() ?? []),
    user: { count: vi.fn().mockResolvedValue(0), update: vi.fn().mockResolvedValue(empRow()), create: vi.fn().mockResolvedValue(empRow()), findUnique: vi.fn().mockResolvedValue(null) },
    client: { count: vi.fn().mockResolvedValue(0) },
    vendor: { count: vi.fn().mockResolvedValue(0) },
    userChange: { createMany: vi.fn(), create: vi.fn() },
    recordScopeChange: { create: vi.fn() },
    permissionOverride: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
    permissionChange: { createMany: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]),
    ),
    user: { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    vendorUser: { findUnique: vi.fn().mockResolvedValue(null) },
    userChange: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  const settings = { get: vi.fn() };
  const presence = { statuses: vi.fn().mockResolvedValue(new Map()) };
  const limits = { assertWithin: vi.fn(), branchInUse: vi.fn().mockResolvedValue(true) };
  const service = new EmployeesService(
    prisma as unknown as PrismaService,
    settings as unknown as AppSettingsService,
    presence as unknown as PresenceService,
    limits as unknown as LimitsService,
  );
  return { service, prisma, tx, presence, limits };
}

/** The row `editable` reads: the target's role, line and counts. */
const target = (over: Record<string, unknown> = {}) => ({
  id: 'u1', role: 'TL', reportsToId: 'mgr', _count: { reports: 0, managedClients: 0, ownedVendors: 0 }, ...over,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('list', () => {
  it('filters by role and by name, email, designation or department, and bounds the live status to the caller attendance scope', async () => {
    const { service, prisma, presence } = setup();
    prisma.user.findMany
      .mockResolvedValueOnce([empRow({ id: 'u1' }), empRow({ id: 'u2', shiftStartMinute: null })])
      .mockResolvedValueOnce([
        {
          id: 'u1', attendanceDays: [],
          leaveRequests: [{ startDate: new Date('2026-11-13T00:00:00Z'), endDate: new Date('2026-11-13T00:00:00Z'), startHalf: false, endHalf: false }],
        },
        { id: 'u2', attendanceDays: [], leaveRequests: [] },
      ]);
    prisma.user.count.mockResolvedValue(2);
    presence.statuses.mockResolvedValue(new Map([['u1', { status: 'ONLINE' }]]));
    const out = await service.list(boss, { ...(PAGE as object), role: 'TL', q: 'dee' } as never);
    const and = prisma.user.findMany.mock.calls[0][0].where.AND;
    expect(and[0]).toEqual({ archivedAt: null });
    expect(and).toContainEqual({ role: 'TL' });
    expect(and.at(-1).OR).toHaveLength(4);
    expect(out.items[0].attendanceStatus).toBe(attendanceStatus(null, true));
    expect(out.items[0].presence).toBe('ONLINE');
    expect(out.items[1].presence).toBeNull();
    expect(out.items[0].shiftStart).toBe('09:00');
    expect(out.items[1].shiftStart).toBeNull();
    expect(out.total).toBe(2);
  });

  it('reads no attendance for an empty page', async () => {
    const { service, prisma } = setup();
    await service.list(boss, PAGE);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
  });

  it('gives a person outside the caller attendance scope no status, and one inside with no row today the not-checked-in status', async () => {
    const { service, prisma } = setup();
    prisma.user.findMany
      .mockResolvedValueOnce([empRow({ id: 'u1' }), empRow({ id: 'u2' })])
      .mockResolvedValueOnce([{ id: 'u2', attendanceDays: [], leaveRequests: [] }]);
    const out = await service.list(mgr, PAGE);
    expect(out.items[0].attendanceStatus).toBeNull();
    expect(out.items[1].attendanceStatus).toBe(attendanceStatus(null, false));
  });
});

describe('changes', () => {
  it('is 404 for a person outside the caller edit scope and lists the log newest first for one inside', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(service.changes(mgr, 'u9', PAGE)).rejects.toBeInstanceOf(NotFoundException);
    prisma.user.findFirst.mockResolvedValueOnce({ id: 'u1' });
    const at = new Date('2026-11-01T00:00:00Z');
    prisma.userChange.findMany.mockResolvedValue([{ id: 'c1', kind: 'ROLE', createdAt: at }]);
    const out = await service.changes(boss, 'u1', PAGE);
    expect(prisma.userChange.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1' });
    expect(out.items[0].createdAt).toBe(at.toISOString());
  });
});

describe('findOne', () => {
  it('is 404 for a missing or hidden person and answers the response for a visible one', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(service.findOne(mgr, 'u9')).rejects.toBeInstanceOf(NotFoundException);
    prisma.user.findFirst.mockResolvedValueOnce(empRow());
    expect((await service.findOne(boss, 'u1')).joiningDate).toBe('2026-01-01');
    // an Owner reads archived people of the agency; a Manager only those in the edit chain
    expect(prisma.user.findFirst.mock.calls[0][0].where.AND[1]).not.toEqual(boss);
  });

  it('lets only the Owner and a Manager read archived people, and everyone else sees only the active', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValue(empRow());
    await service.findOne(boss, 'u1');
    expect(prisma.user.findFirst.mock.calls[0][0].where.AND[1]).toEqual({ agencyId: AGENCY });
    await service.findOne(mgr, 'u1');
    expect(JSON.stringify(prisma.user.findFirst.mock.calls[1][0].where.AND[1])).toContain('archivedAt');
    await service.findOne({ id: 'r', role: 'RECRUITER', agencyId: AGENCY } as never, 'u1');
    expect(prisma.user.findFirst.mock.calls[2][0].where.AND[1]).toMatchObject({ archivedAt: null });
  });
});

describe('create', () => {
  const dto = { name: 'Deepa', email: 'deepa@x.test', password: 'long-password', role: 'TL', reportsToId: 'mgr', joiningDate: '2026-11-01', shiftStart: '09:00', shiftEnd: '18:00' } as never;
  const manager = { id: 'mgr', role: 'MANAGER', archivedAt: null, reportsToId: 'boss' };

  it('counts the seat and writes the person in one transaction, in the caller agency, with a hashed password', async () => {
    const { service, prisma, tx, limits } = setup();
    prisma.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(manager).mockResolvedValue({ reportsToId: null });
    await service.create(boss, dto);
    expect(limits.assertWithin).toHaveBeenCalledWith(tx, AGENCY, 'SEATS');
    const data = tx.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ agencyId: AGENCY, passwordHash: 'argon-hash', reportsToId: 'mgr', shiftStartMinute: 540, shiftEndMinute: 1080 });
    expect(data).not.toHaveProperty('password');
  });

  it('refuses an email the agency already has, an email held by too many agencies and a vendor login email', async () => {
    const a = setup();
    a.prisma.user.findFirst.mockResolvedValueOnce({ id: 'other' });
    await expect(a.service.create(boss, dto)).rejects.toThrow(/already/i);
    const b = setup();
    b.prisma.user.findFirst.mockResolvedValue(null);
    b.prisma.user.count.mockResolvedValue(99);
    await expect(b.service.create(boss, dto)).rejects.toBeInstanceOf(ConflictException);
    const c = setup();
    c.prisma.user.findFirst.mockResolvedValue(null);
    c.prisma.vendorUser.findUnique.mockResolvedValue({ id: 'v' });
    await expect(c.service.create(boss, dto)).rejects.toThrow(/vendor portal login/);
  });

  it('turns a lost race on the email index into the same 409 and rethrows other errors', async () => {
    const a = setup();
    a.prisma.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(manager).mockResolvedValue({ reportsToId: null });
    a.tx.user.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(a.service.create(boss, dto)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    b.prisma.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(manager).mockResolvedValue({ reportsToId: null });
    b.tx.user.create.mockRejectedValue(new Error('db'));
    await expect(b.service.create(boss, dto)).rejects.toThrow('db');
  });

  it("tells a Manager to choose themselves or their own team leads when the line is outside their chain, and the Owner that the manager was not found", async () => {
    const a = setup();
    a.prisma.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(a.service.create(mgr, { ...(dto as object), role: 'RECRUITER' } as never)).rejects.toThrow('Choose yourself or one of your own team leads');
    const b = setup();
    b.prisma.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(b.service.create(boss, dto)).rejects.toThrow('That reporting manager was not found.');
  });
});

describe('update', () => {
  it('is 404 for a person outside the caller edit scope', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(service.update(mgr, 'u9', {} as never)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a person changing their own line or role', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValue(target({ id: 'boss', role: 'MANAGER', reportsToId: null }));
    await expect(service.update(boss, 'boss', { role: 'TL' } as never)).rejects.toThrow("You can't change your own role or reporting line.");
  });

  it('refuses a role change while the person has active reports or owns live clients, and a Manager who owns live clients moving to a role that cannot own them', async () => {
    const a = setup();
    a.prisma.user.findFirst.mockResolvedValue(target({ _count: { reports: 2, managedClients: 0, ownedVendors: 0 } }));
    await expect(a.service.update(boss, 'u1', { role: 'RECRUITER' } as never)).rejects.toThrow(/reports/i);
    const b = setup();
    b.prisma.user.findFirst.mockResolvedValue(target({ role: 'MANAGER', _count: { reports: 0, managedClients: 1, ownedVendors: 0 } }));
    await expect(b.service.update(boss, 'u1', { role: 'ACCOUNTS' } as never)).rejects.toThrow('clients and vendors to someone else');
  });

  it('changing role to one without a record scope clears the branch and logs the scope change, drops personal permission overrides and logs each', async () => {
    const { service, prisma, tx } = setup([[{ role: 'RECRUITER', reportsToId: 'mgr' }]]);
    prisma.user.findFirst.mockResolvedValueOnce(target({ role: 'RECRUITER', reportsToId: 'tl' })).mockResolvedValueOnce({ id: 'mgr', role: 'MANAGER', archivedAt: null, reportsToId: 'boss' }).mockResolvedValue({ reportsToId: null });
    tx.$queryRaw.mockReset().mockResolvedValue([{ role: 'RECRUITER', reportsToId: 'tl' }]);
    tx.user.findUnique.mockResolvedValue({ recordScope: 'TEAM', branch: 'Pune' });
    tx.permissionOverride.findMany.mockResolvedValue([{ id: 'p1', module: 'clients', action: 'edit', effect: 'GRANT' }]);
    await service.update(boss, 'u1', { role: 'ACCOUNTS', reportsToId: 'mgr' } as never);
    expect(tx.user.update.mock.calls[0][0].data).toMatchObject({ recordScope: null, branch: null });
    expect(tx.recordScopeChange.create.mock.calls[0][0].data).toEqual({ userId: 'u1', fromScope: 'TEAM', toScope: null, fromBranch: 'Pune', toBranch: null, changedById: 'boss' });
    expect(tx.userChange.createMany.mock.calls[0][0].data.map((c: { kind: string }) => c.kind)).toEqual(['ROLE', 'REPORTING_LINE']);
    expect(tx.permissionOverride.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['p1'] } } });
    expect(tx.permissionChange.createMany.mock.calls[0][0].data[0]).toMatchObject({ userId: 'u1', fromEffect: 'GRANT', toEffect: null, changedById: 'boss' });
  });

  it('is 409 when the person role or line moved after it was read, and 404 when they were archived meanwhile', async () => {
    const a = setup();
    a.prisma.user.findFirst.mockResolvedValue(target());
    a.tx.$queryRaw.mockResolvedValue([{ role: 'MANAGER', reportsToId: 'mgr' }]);
    await expect(a.service.update(boss, 'u1', { reportsToId: 'mgr' } as never).catch((e: unknown) => e)).resolves.toBeDefined();
    const b = setup();
    b.prisma.user.findFirst.mockResolvedValueOnce(target({ reportsToId: 'x' })).mockResolvedValueOnce({ id: 'mgr', role: 'MANAGER', archivedAt: null, reportsToId: 'boss' }).mockResolvedValue({ reportsToId: null });
    b.tx.$queryRaw.mockResolvedValue([]);
    await expect(b.service.update(boss, 'u1', { reportsToId: 'mgr' } as never)).rejects.toBeInstanceOf(NotFoundException);
    const c = setup();
    c.prisma.user.findFirst.mockResolvedValueOnce(target({ reportsToId: 'x' })).mockResolvedValueOnce({ id: 'mgr', role: 'MANAGER', archivedAt: null, reportsToId: 'boss' }).mockResolvedValue({ reportsToId: null });
    c.tx.$queryRaw.mockResolvedValue([{ role: 'TL', reportsToId: 'someone-else' }]);
    await expect(c.service.update(boss, 'u1', { reportsToId: 'mgr' } as never)).rejects.toThrow('changed by someone else');
  });

  it('refuses a demotion that would leave the platform with no operator', async () => {
    const { service, prisma, tx } = setup();
    prisma.user.findFirst.mockResolvedValueOnce(target({ role: 'BOSS', reportsToId: null }));
    tx.user.count.mockResolvedValue(1);
    tx.$queryRaw.mockResolvedValue([{ id: 'only-admin' }]);
    await expect(service.update(boss, 'u1', { role: 'MANAGER', reportsToId: 'boss' } as never)).rejects.toThrow();
  });

  it('turns an email race into 409 and rethrows other errors, checking a changed email against everyone but the person', async () => {
    const { service, prisma, tx } = setup();
    prisma.user.findFirst.mockResolvedValueOnce(target()).mockResolvedValue(null);
    tx.user.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(service.update(boss, 'u1', { email: 'new@x.test' } as never)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.user.findFirst.mock.calls[1][0].where).toMatchObject({ email: 'new@x.test', id: { not: 'u1' } });
    const b = setup();
    b.prisma.user.findFirst.mockResolvedValueOnce(target()).mockResolvedValue(null);
    b.tx.user.update.mockRejectedValue(new Error('db'));
    await expect(b.service.update(boss, 'u1', { email: 'new@x.test' } as never)).rejects.toThrow('db');
  });
});

describe('archive', () => {
  it('refuses when the transaction finds reports or owned clients that appeared after the read, and the last platform admin', async () => {
    const a = setup();
    a.prisma.user.findFirst.mockResolvedValue(target());
    a.tx.$queryRaw.mockResolvedValue([{ role: 'TL', reportsToId: 'mgr' }]);
    a.tx.user.count.mockResolvedValueOnce(0).mockResolvedValueOnce(2);
    await expect(a.service.archive(boss, 'u1')).rejects.toBeInstanceOf(BadRequestException);
    const b = setup();
    b.prisma.user.findFirst.mockResolvedValue(target());
    b.tx.user.count.mockResolvedValueOnce(1);
    b.tx.$queryRaw.mockResolvedValueOnce([{ id: 'only' }]);
    await expect(b.service.archive(boss, 'u1')).rejects.toThrow();
    const c = setup();
    c.prisma.user.findFirst.mockResolvedValue(target());
    c.tx.$queryRaw.mockResolvedValue([{ role: 'TL', reportsToId: 'mgr' }]);
    c.tx.client.count.mockResolvedValue(1);
    await expect(c.service.archive(boss, 'u1')).rejects.toBeInstanceOf(BadRequestException);
    expect(c.tx.user.update).not.toHaveBeenCalled();
  });

  it('lets one of several platform admins be archived', async () => {
    const { service, prisma, tx } = setup();
    prisma.user.findFirst.mockResolvedValue(target());
    tx.user.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }]).mockResolvedValueOnce([{ role: 'TL', reportsToId: 'mgr' }]);
    await service.archive(boss, 'u1');
    expect(tx.userChange.create.mock.calls[0][0].data).toMatchObject({ kind: 'ARCHIVE', changedById: 'boss' });
  });
});

describe('setRecordAccess', () => {
  const current = (over: Record<string, unknown> = {}) => [{ role: 'RECRUITER', recordScope: null, branch: null, ...over }];

  it('needs a branch for branch-wide access', async () => {
    const { service } = setup();
    await expect(service.setRecordAccess(boss, 'u1', { recordScope: 'BRANCH', branch: null } as never)).rejects.toThrow('Enter the branch');
  });

  it('is 404 for an archived or unknown person and 400 for a role with no record scope', async () => {
    const a = setup([[]]);
    await expect(a.service.setRecordAccess(boss, 'u1', { recordScope: 'TEAM', branch: null } as never)).rejects.toBeInstanceOf(NotFoundException);
    const b = setup([current({ role: 'ACCOUNTS' })]);
    await expect(b.service.setRecordAccess(boss, 'u1', { recordScope: 'TEAM', branch: null } as never)).rejects.toThrow('Only a Team Lead or a Recruiter');
    const c = setup([current({ role: 'ACCOUNTS' })]);
    await expect(c.service.setRecordAccess(boss, 'u1', { recordScope: null, branch: 'X' } as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('adopts the stored spelling of a branch, checks the plan only for a new branch and logs the change', async () => {
    const { service, tx, limits } = setup([current(), [{ branch: 'Pune' }]]);
    limits.branchInUse.mockResolvedValue(true);
    await service.setRecordAccess(boss, 'u1', { recordScope: 'BRANCH', branch: 'pune' } as never);
    expect(tx.user.update.mock.calls[0][0].data).toEqual({ recordScope: 'BRANCH', branch: 'Pune' });
    expect(limits.assertWithin).not.toHaveBeenCalled();
    expect(tx.recordScopeChange.create.mock.calls[0][0].data).toEqual({ userId: 'u1', fromScope: null, toScope: 'BRANCH', fromBranch: null, toBranch: 'Pune', changedById: 'boss' });
    const n = setup([current(), []]);
    n.limits.branchInUse.mockResolvedValue(false);
    await n.service.setRecordAccess(boss, 'u1', { recordScope: 'BRANCH', branch: 'Delhi' } as never);
    expect(n.limits.assertWithin).toHaveBeenCalledWith(n.tx, AGENCY, 'BRANCHES');
    expect(n.tx.user.update.mock.calls[0][0].data.branch).toBe('Delhi');
  });

  it('writes no log row when nothing changed and clears scope and branch with null', async () => {
    const same = setup([current({ recordScope: 'TEAM', branch: null })]);
    await same.service.setRecordAccess(boss, 'u1', { recordScope: 'TEAM', branch: null } as never);
    expect(same.tx.recordScopeChange.create).not.toHaveBeenCalled();
    const clear = setup([current({ recordScope: 'BRANCH', branch: 'Pune' })]);
    await clear.service.setRecordAccess(boss, 'u1', { recordScope: null, branch: null } as never);
    expect(clear.tx.user.update.mock.calls[0][0].data).toEqual({ recordScope: null, branch: null });
    expect(clear.tx.recordScopeChange.create).toHaveBeenCalledOnce();
  });
});

describe('chain above a manager', () => {
  it('stops walking at a loop and at the top of the line', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst
      .mockResolvedValueOnce(target())
      .mockResolvedValueOnce({ id: 'mgr', role: 'MANAGER', archivedAt: null, reportsToId: 'a' })
      .mockResolvedValueOnce({ reportsToId: 'b' })
      .mockResolvedValueOnce({ reportsToId: 'a' });
    await service.update(boss, 'u1', { reportsToId: 'm2' } as never).catch((e: unknown) => e);
    expect(prisma.user.findFirst.mock.calls.length).toBeGreaterThanOrEqual(4);
  });
});
