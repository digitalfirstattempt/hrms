import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { lockClient } from '../clients/lock-client.js';
import {
  deploymentClientScope,
  employeeDeploymentScope,
} from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  DEPLOYMENT_SELECT,
  EmployeeDeploymentsService,
  toResponse,
} from './employee-deployments.service.js';

vi.mock('../clients/lock-client.js', () => ({
  lockClient: vi.fn().mockResolvedValue(undefined),
}));

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role, n = 1) => ({ agencyId: AGENCY, id: id(n), role });
const OWNER = as('BOSS');
const MANAGER = as('MANAGER', 2);

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.0',
  });

const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

const deploymentRow = (over: Record<string, unknown> = {}) => ({
  id: id(50),
  site: 'Pune plant',
  branch: null,
  department: null,
  startsOn: dbDate('2026-11-20'),
  endsOn: null,
  status: 'ACTIVE',
  note: null,
  joiningConfirmedOn: null,
  createdAt: new Date('2026-11-20T04:00:00.000Z'),
  updatedAt: new Date('2026-11-21T04:00:00.000Z'),
  user: { id: id(7), name: 'Deepa' },
  client: { id: id(20), code: 'CLI-0001', name: 'Acme' },
  agreement: null,
  ...over,
});

const writableRow = (over: Record<string, unknown> = {}) => ({
  id: id(50),
  userId: id(7),
  clientId: id(20),
  agreementId: null,
  status: 'ACTIVE',
  startsOn: dbDate('2026-11-20'),
  endsOn: null,
  ...over,
});

describe('toResponse', () => {
  it('renders dates as YYYY-MM-DD and timestamps as ISO, with the person as `employee`', () => {
    const out = toResponse(
      deploymentRow({
        endsOn: dbDate('2026-12-01'),
        joiningConfirmedOn: dbDate('2026-11-22'),
      }) as never,
    );
    expect(out).toMatchObject({
      employee: { id: id(7), name: 'Deepa' },
      startsOn: '2026-11-20',
      endsOn: '2026-12-01',
      joiningConfirmedOn: '2026-11-22',
      createdAt: '2026-11-20T04:00:00.000Z',
      updatedAt: '2026-11-21T04:00:00.000Z',
    });
    expect(out).not.toHaveProperty('user');
  });

  it('keeps open-ended and unconfirmed dates null', () => {
    const out = toResponse(deploymentRow() as never);
    expect(out.endsOn).toBeNull();
    expect(out.joiningConfirmedOn).toBeNull();
  });
});

describe('EmployeeDeploymentsService', () => {
  let tx: Record<string, Record<string, ReturnType<typeof vi.fn>>>;
  let prisma: Record<string, unknown>;
  let service: EmployeeDeploymentsService;
  let deploymentFindMany: ReturnType<typeof vi.fn>;
  let deploymentCount: ReturnType<typeof vi.fn>;
  let deploymentFindFirst: ReturnType<typeof vi.fn>;
  let clientFindFirst: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.mocked(lockClient).mockClear();
    deploymentFindMany = vi.fn().mockResolvedValue([]);
    deploymentCount = vi.fn().mockResolvedValue(0);
    deploymentFindFirst = vi.fn().mockResolvedValue(writableRow());
    clientFindFirst = vi.fn().mockResolvedValue({ id: id(20) });
    tx = {
      client: { findFirst: clientFindFirst },
      user: { findFirst: vi.fn().mockResolvedValue({ id: id(7) }) },
      clientAgreement: { findFirst: vi.fn().mockResolvedValue({ id: id(30) }) },
      employeeDeployment: {
        findFirst: deploymentFindFirst,
        create: vi.fn().mockResolvedValue(deploymentRow()),
        update: vi.fn().mockResolvedValue(deploymentRow()),
      },
      employeeDeploymentChange: { create: vi.fn().mockResolvedValue({}) },
      deploymentTimesheetDay: { count: vi.fn().mockResolvedValue(0) },
      deploymentTimesheet: { findMany: vi.fn().mockResolvedValue([]) },
    };
    prisma = {
      client: { findFirst: clientFindFirst },
      employeeDeployment: {
        findMany: deploymentFindMany,
        count: deploymentCount,
        findFirst: deploymentFindFirst,
      },
      $transaction: vi.fn(async (arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: typeof tx) => unknown)(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new EmployeeDeploymentsService(
      prisma as unknown as PrismaService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('list', () => {
    const query = { page: 1, pageSize: 20 };

    it('applies the caller scope, no filters, and the live-first order', async () => {
      deploymentFindMany.mockResolvedValueOnce([deploymentRow()]);
      deploymentCount.mockResolvedValueOnce(1);
      const page = await service.list(MANAGER, query as never);
      const args = deploymentFindMany.mock.calls[0][0];
      expect(args.where).toEqual({
        AND: [employeeDeploymentScope(MANAGER), {}, {}, {}, {}],
      });
      expect(args.where.AND[0]).toEqual({ client: { managerId: MANAGER.id } });
      expect(args.orderBy).toEqual([
        { status: 'asc' },
        { startsOn: 'desc' },
        { id: 'asc' },
      ]);
      expect(args.select).toBe(DEPLOYMENT_SELECT);
      expect(args.skip).toBe(0);
      expect(args.take).toBe(20);
      expect(deploymentCount).toHaveBeenCalledWith({ where: args.where });
      expect(page).toMatchObject({ total: 1, page: 1, pageSize: 20 });
      expect(page.items).toHaveLength(1);
    });

    it('adds the person, client and status filters and the four-column search', async () => {
      await service.list(OWNER, {
        ...query,
        userId: id(7),
        clientId: id(20),
        status: 'ON_HOLD',
        q: 'pune',
      } as never);
      const { where } = deploymentFindMany.mock.calls[0][0];
      expect(where.AND).toEqual([
        { client: { agencyId: AGENCY } },
        { userId: id(7) },
        { clientId: id(20) },
        { status: 'ON_HOLD' },
        {
          OR: [
            { user: { name: { contains: 'pune', mode: 'insensitive' } } },
            { site: { contains: 'pune', mode: 'insensitive' } },
            { branch: { contains: 'pune', mode: 'insensitive' } },
            { department: { contains: 'pune', mode: 'insensitive' } },
          ],
        },
      ]);
      expect(deploymentCount).toHaveBeenCalledWith({ where });
    });

    it('gives a role with no deployment scope a filter that matches nothing', async () => {
      await service.list(as('RECRUITER', 9), query as never);
      const { where } = deploymentFindMany.mock.calls[0][0];
      expect(where.AND[0]).toEqual(employeeDeploymentScope(as('RECRUITER', 9)));
      expect(deploymentClientScope(as('RECRUITER', 9))).toEqual({
        id: { in: [] },
      });
    });

    it('past the last page returns no items but the true total', async () => {
      deploymentFindMany.mockResolvedValueOnce([]);
      deploymentCount.mockResolvedValueOnce(3);
      const page = await service.list(OWNER, {
        page: 9,
        pageSize: 20,
      } as never);
      expect(page.items).toEqual([]);
      expect(page.total).toBe(3);
      expect(deploymentFindMany.mock.calls[0][0].skip).toBe(160);
    });
  });

  describe('create', () => {
    const dto = {
      userId: id(7),
      clientId: id(20),
      site: 'Pune plant',
      startsOn: '2026-11-20',
    };

    it('writes the deployment and its first change row under the client lock', async () => {
      const out = await service.create(OWNER, {
        ...dto,
        agreementId: id(30),
        branch: 'Pune',
        department: 'Ops',
        note: 'First site',
        endsOn: '2026-12-31',
      } as never);
      expect(lockClient).toHaveBeenCalledWith(tx, id(20));
      expect(tx.employeeDeployment.create).toHaveBeenCalledWith({
        data: {
          userId: id(7),
          clientId: id(20),
          agreementId: id(30),
          site: 'Pune plant',
          branch: 'Pune',
          department: 'Ops',
          startsOn: dbDate('2026-11-20'),
          endsOn: dbDate('2026-12-31'),
          status: 'ACTIVE',
          note: 'First site',
          createdById: OWNER.id,
          changes: {
            create: {
              fromStatus: null,
              toStatus: 'ACTIVE',
              changedById: OWNER.id,
            },
          },
        },
        select: DEPLOYMENT_SELECT,
      });
      expect(out.startsOn).toBe('2026-11-20');
    });

    it('stores nulls for the optional fields and honours an ON_HOLD start', async () => {
      await service.create(OWNER, { ...dto, status: 'ON_HOLD' } as never);
      const { data } = tx.employeeDeployment.create.mock.calls[0][0];
      expect(data).toMatchObject({
        agreementId: null,
        branch: null,
        department: null,
        endsOn: null,
        note: null,
        status: 'ON_HOLD',
      });
      expect(data.changes.create.toStatus).toBe('ON_HOLD');
    });

    it('refuses an end date before the start before any database call, and allows the same day', async () => {
      await expect(
        service.create(OWNER, { ...dto, endsOn: '2026-11-19' } as never),
      ).rejects.toThrow(
        new BadRequestException(
          'The end date cannot be before the start date.',
        ),
      );
      expect(clientFindFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      await expect(
        service.create(OWNER, { ...dto, endsOn: '2026-11-20' } as never),
      ).resolves.toBeDefined();
    });

    it('is a 404 for a client outside the scope or archived, before the transaction', async () => {
      clientFindFirst.mockResolvedValueOnce(null);
      await expect(service.create(MANAGER, dto as never)).rejects.toThrow(
        new NotFoundException('This client was not found.'),
      );
      expect(clientFindFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: id(20) },
            { managerId: MANAGER.id },
            { archivedAt: null },
          ],
        },
        select: { id: true },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('re-checks the client inside the transaction (archived in between is a 404)', async () => {
      clientFindFirst
        .mockResolvedValueOnce({ id: id(20) })
        .mockResolvedValueOnce(null);
      await expect(service.create(OWNER, dto as never)).rejects.toThrow(
        NotFoundException,
      );
      expect(tx.employeeDeployment.create).not.toHaveBeenCalled();
    });

    it('is a 404 for an unknown, archived or other-agency employee', async () => {
      tx.user.findFirst.mockResolvedValueOnce(null);
      await expect(service.create(OWNER, dto as never)).rejects.toThrow(
        new NotFoundException('This employee was not found.'),
      );
      expect(tx.user.findFirst).toHaveBeenCalledWith({
        where: { id: id(7), agencyId: AGENCY, archivedAt: null },
        select: { id: true },
      });
      expect(tx.employeeDeployment.create).not.toHaveBeenCalled();
    });

    it("is a 404 for a contract that is not the client's or is archived", async () => {
      tx.clientAgreement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.create(OWNER, { ...dto, agreementId: id(31) } as never),
      ).rejects.toThrow(
        new NotFoundException('This contract was not found for this client.'),
      );
      expect(tx.clientAgreement.findFirst).toHaveBeenCalledWith({
        where: { id: id(31), clientId: id(20), archivedAt: null },
        select: { id: true },
      });
      expect(tx.employeeDeployment.create).not.toHaveBeenCalled();
    });

    it('does not look up a contract when none is given', async () => {
      await service.create(OWNER, { ...dto, agreementId: null } as never);
      expect(tx.clientAgreement.findFirst).not.toHaveBeenCalled();
    });

    it('answers a second active deployment with the same 409, and rethrows other errors', async () => {
      tx.employeeDeployment.create.mockRejectedValueOnce(uniqueViolation());
      await expect(service.create(OWNER, dto as never)).rejects.toThrow(
        new ConflictException(
          'This employee already has an active deployment. End it or put it on hold first.',
        ),
      );
      const boom = new Error('boom');
      tx.employeeDeployment.create.mockRejectedValueOnce(boom);
      await expect(service.create(OWNER, dto as never)).rejects.toBe(boom);
    });
  });

  describe('update', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      // 6 Dec 2026, 01:30 India time, still 5 Dec in UTC.
      vi.setSystemTime(new Date('2026-12-05T20:00:00.000Z'));
    });

    it('is a 404 outside the scope or for an archived client, with the scope in the lookup', async () => {
      deploymentFindFirst.mockResolvedValueOnce(null);
      await expect(
        service.update(MANAGER, id(50), { site: 'x' }),
      ).rejects.toThrow(
        new NotFoundException('This deployment was not found.'),
      );
      expect(deploymentFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: id(50) },
              { client: { archivedAt: null } },
              { client: { managerId: MANAGER.id } },
            ],
          },
        }),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses to change an ended deployment', async () => {
      deploymentFindFirst.mockResolvedValueOnce(
        writableRow({ status: 'ENDED' }),
      );
      await expect(
        service.update(OWNER, id(50), { site: 'x' }),
      ).rejects.toThrow(
        new ConflictException('An ended deployment cannot be changed.'),
      );
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
    });

    it('ending without a date ends it on the India business day', async () => {
      await service.update(OWNER, id(50), { status: 'ENDED' });
      const { data } = tx.employeeDeployment.update.mock.calls[0][0];
      expect(data.endsOn).toEqual(dbDate('2026-12-06'));
      expect(data.status).toBe('ENDED');
    });

    it('ending with an explicit null end date also ends it today', async () => {
      await service.update(OWNER, id(50), { status: 'ENDED', endsOn: null });
      expect(tx.employeeDeployment.update.mock.calls[0][0].data.endsOn).toEqual(
        dbDate('2026-12-06'),
      );
    });

    it('keeps the stored dates when the dto leaves them out and writes undefined for the rest', async () => {
      deploymentFindFirst.mockResolvedValue(
        writableRow({ endsOn: dbDate('2026-12-31') }),
      );
      await service.update(OWNER, id(50), { site: 'New site' });
      const args = tx.employeeDeployment.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: id(50) });
      expect(args.data).toEqual({
        agreementId: undefined,
        site: 'New site',
        branch: undefined,
        department: undefined,
        startsOn: dbDate('2026-11-20'),
        endsOn: dbDate('2026-12-31'),
        status: 'ACTIVE',
        note: undefined,
      });
      // The dates did not change: no timesheet query.
      expect(tx.deploymentTimesheetDay.count).not.toHaveBeenCalled();
    });

    it('writes explicit nulls to clear the optional fields', async () => {
      await service.update(OWNER, id(50), {
        agreementId: null,
        branch: null,
        department: null,
        note: null,
        endsOn: null,
      });
      expect(tx.employeeDeployment.update.mock.calls[0][0].data).toMatchObject({
        agreementId: null,
        branch: null,
        department: null,
        note: null,
        endsOn: null,
      });
      expect(tx.clientAgreement.findFirst).not.toHaveBeenCalled();
    });

    it('writes a change row only when the status changes', async () => {
      await service.update(OWNER, id(50), { status: 'ACTIVE' });
      expect(tx.employeeDeploymentChange.create).not.toHaveBeenCalled();
      await service.update(OWNER, id(50), { status: 'ON_HOLD' });
      expect(tx.employeeDeploymentChange.create).toHaveBeenCalledWith({
        data: {
          deploymentId: id(50),
          fromStatus: 'ACTIVE',
          toStatus: 'ON_HOLD',
          changedById: OWNER.id,
        },
      });
    });

    it('locks the client of the deployment and re-reads it inside the transaction', async () => {
      await service.update(OWNER, id(50), { site: 'x' });
      expect(lockClient).toHaveBeenCalledWith(tx, id(20));
      expect(deploymentFindFirst).toHaveBeenCalledTimes(2);
    });

    it('rejects an end before the start and allows the same day', async () => {
      await expect(
        service.update(OWNER, id(50), { endsOn: '2026-11-19' }),
      ).rejects.toThrow(
        new BadRequestException(
          'The end date cannot be before the start date.',
        ),
      );
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
      await expect(
        service.update(OWNER, id(50), { endsOn: '2026-11-20' }),
      ).resolves.toBeDefined();
    });

    it("validates a new contract against the deployment's own client", async () => {
      await service.update(OWNER, id(50), { agreementId: id(31) });
      expect(tx.clientAgreement.findFirst).toHaveBeenCalledWith({
        where: { id: id(31), clientId: id(20), archivedAt: null },
        select: { id: true },
      });
      tx.clientAgreement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.update(OWNER, id(50), { agreementId: id(32) }),
      ).rejects.toThrow(
        new NotFoundException('This contract was not found for this client.'),
      );
    });

    it('answers a second active deployment (ON_HOLD back to ACTIVE) with the same 409', async () => {
      deploymentFindFirst.mockResolvedValue(writableRow({ status: 'ON_HOLD' }));
      tx.employeeDeployment.update.mockRejectedValueOnce(uniqueViolation());
      await expect(
        service.update(OWNER, id(50), { status: 'ACTIVE' }),
      ).rejects.toThrow(
        new ConflictException(
          'This employee already has an active deployment. End it or put it on hold first.',
        ),
      );
      tx.employeeDeployment.update.mockRejectedValueOnce(new Error('boom'));
      await expect(
        service.update(OWNER, id(50), { status: 'ACTIVE' }),
      ).rejects.toThrow('boom');
    });

    it('a date edit that strands a recorded timesheet day is a 409 and writes nothing', async () => {
      tx.deploymentTimesheetDay.count.mockResolvedValueOnce(1);
      await expect(
        service.update(OWNER, id(50), { startsOn: '2026-11-25' }),
      ).rejects.toThrow(ConflictException);
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
    });
  });

  describe('assertTimesheetsHold', () => {
    const before: { startsOn: Date; endsOn: Date | null } = {
      startsOn: dbDate('2026-11-20'),
      endsOn: null,
    };
    const run = (startsOn: string, endsOn: string | null, b = before) =>
      service.assertTimesheetsHold(tx as never, id(50), b, startsOn, endsOn);

    it('returns at once when the dates are unchanged', async () => {
      await run('2026-11-20', null);
      await run('2026-11-20', '2026-12-31', {
        startsOn: dbDate('2026-11-20'),
        endsOn: dbDate('2026-12-31'),
      });
      expect(tx.deploymentTimesheetDay.count).not.toHaveBeenCalled();
      expect(tx.deploymentTimesheet.findMany).not.toHaveBeenCalled();
    });

    it('counts recorded days before the new start and after the new end', async () => {
      await run('2026-11-25', '2026-12-10');
      expect(tx.deploymentTimesheetDay.count).toHaveBeenCalledWith({
        where: {
          timesheet: { deploymentId: id(50) },
          OR: [
            { day: { lt: dbDate('2026-11-25') } },
            { day: { gt: dbDate('2026-12-10') } },
          ],
        },
      });
    });

    it('checks only the lower bound for an open-ended deployment', async () => {
      await run('2026-11-25', null);
      expect(tx.deploymentTimesheetDay.count.mock.calls[0][0].where.OR).toEqual(
        [{ day: { lt: dbDate('2026-11-25') } }],
      );
    });

    it('throws 409 when a day is stranded and goes on when none is', async () => {
      tx.deploymentTimesheetDay.count.mockResolvedValueOnce(2);
      await expect(run('2026-11-25', null)).rejects.toThrow(ConflictException);
      expect(tx.deploymentTimesheet.findMany).not.toHaveBeenCalled();
      await expect(run('2026-11-25', null)).resolves.toBeUndefined();
      expect(tx.deploymentTimesheet.findMany).toHaveBeenCalledWith({
        where: { deploymentId: id(50), status: 'CLIENT_APPROVED' },
        select: { month: true },
      });
    });

    it('lets an approved month keep its days, but not lose or shift them', async () => {
      tx.deploymentTimesheet.findMany.mockResolvedValue([
        { month: dbDate('2026-12-01') },
      ]);
      // December is untouched by a later January end date.
      await expect(run('2026-11-20', '2027-01-15')).resolves.toBeUndefined();
      // A new end in mid December shortens the approved month.
      await expect(run('2026-11-20', '2026-12-15')).rejects.toThrow(
        ConflictException,
      );
      // Moving the start into December changes the first day (and the count).
      await expect(run('2026-12-05', null)).rejects.toThrow(ConflictException);
    });

    it('same length and first day in the approved month passes (end moves outside the month)', async () => {
      tx.deploymentTimesheet.findMany.mockResolvedValue([
        { month: dbDate('2026-11-01') },
      ]);
      await expect(run('2026-11-20', '2026-12-05')).resolves.toBeUndefined();
    });
  });

  describe('assertDates', () => {
    it('accepts an open end, the same day and a later day; refuses an earlier one', () => {
      expect(() => service.assertDates('2026-11-20', null)).not.toThrow();
      expect(() =>
        service.assertDates('2026-11-20', '2026-11-20'),
      ).not.toThrow();
      expect(() =>
        service.assertDates('2026-11-20', '2026-11-21'),
      ).not.toThrow();
      expect(() => service.assertDates('2026-11-20', '2026-11-19')).toThrow(
        BadRequestException,
      );
    });
  });

  describe('writable', () => {
    it('reads the fields its callers use and returns the row', async () => {
      const row = await service.writable(OWNER, id(50));
      expect(row).toEqual(writableRow());
      expect(deploymentFindFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: id(50) },
            { client: { archivedAt: null } },
            { client: { agencyId: AGENCY } },
          ],
        },
        select: {
          id: true,
          userId: true,
          clientId: true,
          agreementId: true,
          status: true,
          startsOn: true,
          endsOn: true,
        },
      });
    });

    it('uses the given transaction client instead of the pool', async () => {
      const other = {
        employeeDeployment: {
          findFirst: vi.fn().mockResolvedValue(writableRow()),
        },
      };
      await service.writable(OWNER, id(50), other as never);
      expect(other.employeeDeployment.findFirst).toHaveBeenCalledTimes(1);
      expect(deploymentFindFirst).not.toHaveBeenCalled();
    });
  });
});
