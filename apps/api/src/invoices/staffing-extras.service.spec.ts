import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { STAFFING_EXTRA_KINDS, staffingExtraMarkup } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  StaffingExtrasService,
  toExtraResponse,
} from './staffing-extras.service.js';

/**
 * Overtime, incentives and reimbursements billed to a staffing client (T-906, D-387 to D-389): the scope and lock every
 * write runs under, the date rules in India time, the step conflicts, and the amounts each write stores.
 */

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const EXTRA = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const EMP = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
// 19:00 UTC on the 13th is already the 14th in India.
const NOW = new Date('2026-10-13T19:00:00Z');
const OWNER = {
  agencyId: AGENCY,
  id: ME,
  role: 'BOSS' as const,
  reportsToId: null,
};
const ACCOUNTS = { ...OWNER, role: 'ACCOUNTS' as const };
const MANAGER = { ...OWNER, role: 'MANAGER' as const };

const ROW = {
  id: EXTRA,
  month: new Date('2026-09-01T00:00:00Z'),
  kind: 'OVERTIME',
  description: 'Night shift',
  employee: { id: EMP, name: 'Deepa' },
  costPaise: 10000,
  treatment: 'PASS_THROUGH',
  markupBasisPoints: null,
  pureAgent: false,
  status: 'PENDING',
  approverName: null,
  approvedOn: null,
  approvalNote: null,
  cancelledAt: null,
  cancelReason: null,
  invoice: null,
  createdBy: { id: ME, name: 'Deepa' },
  createdAt: new Date('2026-10-01T05:00:00Z'),
};

function setup(opts: { inScope?: boolean; locked?: boolean } = {}) {
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue(opts.locked === false ? [] : [{ id: CLIENT }]),
    client: {
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.inScope === false ? null : { id: CLIENT }),
    },
    employeeDeployment: { findFirst: vi.fn().mockResolvedValue({ id: 'd1' }) },
    staffingExtra: {
      create: vi.fn().mockResolvedValue({ id: EXTRA }),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi.fn().mockResolvedValue(ROW),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn().mockResolvedValue(0),
    },
    staffingExtraChange: {
      create: vi.fn().mockResolvedValue({ id: 'ch1' }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    clientExtraDefault: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return {
    tx,
    prisma,
    service: new StaffingExtrasService(prisma as unknown as PrismaService),
  };
}

const RECORD = {
  month: '2026-09',
  kind: 'OVERTIME' as const,
  description: 'Night shift',
  costPaise: 12345,
  treatment: 'PASS_THROUGH' as const,
};

describe('toExtraResponse', () => {
  it('bills the cost at cost for a pass-through, with a zero markup', () => {
    const out = toExtraResponse(ROW as never);
    expect(out).toMatchObject({
      month: '2026-09-01',
      markupPaise: 0,
      billedPaise: 10000,
      approvedOn: null,
      cancelledAt: null,
      createdAt: '2026-10-01T05:00:00.000Z',
    });
  });

  it('adds the rounded markup for a markup treatment', () => {
    const row = {
      ...ROW,
      costPaise: 10001,
      treatment: 'MARKUP',
      markupBasisPoints: 1000,
    };
    const out = toExtraResponse(row as never);
    expect(out.markupPaise).toBe(staffingExtraMarkup(10001, row as never));
    expect(out.markupPaise).toBe(1000);
    expect(out.billedPaise).toBe(11001);
  });

  it('writes the approval day and the cancel time as strings', () => {
    const out = toExtraResponse({
      ...ROW,
      approvedOn: new Date('2026-09-20T00:00:00Z'),
      cancelledAt: new Date('2026-10-02T04:00:00Z'),
    } as never);
    expect(out.approvedOn).toBe('2026-09-20');
    expect(out.cancelledAt).toBe('2026-10-02T04:00:00.000Z');
  });
});

describe('StaffingExtrasService.record', () => {
  it('refuses a pure agent that is not a reimbursement at cost', async () => {
    const { prisma, service } = setup();
    const bad = [
      {
        ...RECORD,
        kind: 'REIMBURSEMENT' as const,
        treatment: 'MARKUP' as const,
        markupBasisPoints: 500,
        pureAgent: true,
      },
      { ...RECORD, kind: 'OVERTIME' as const, pureAgent: true },
      { ...RECORD, kind: 'INCENTIVE' as const, pureAgent: true },
    ];
    for (const dto of bad) {
      await expect(service.record(OWNER, CLIENT, dto, NOW)).rejects.toThrow(
        new BadRequestException(
          'Only a reimbursement billed at cost can be billed as a pure agent, without GST.',
        ),
      );
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('accepts a pure-agent reimbursement at cost', async () => {
    const { tx, service } = setup();
    await service.record(
      OWNER,
      CLIENT,
      { ...RECORD, kind: 'REIMBURSEMENT', pureAgent: true },
      NOW,
    );
    expect(tx.staffingExtra.create.mock.calls[0]?.[0].data.pureAgent).toBe(
      true,
    );
  });

  it('refuses a treatment and markup the shared rule rejects, before any transaction', async () => {
    const { prisma, service } = setup();
    await expect(
      service.record(
        OWNER,
        CLIENT,
        { ...RECORD, treatment: 'MARKUP', markupBasisPoints: null },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException('Enter the markup between 0.01% and 100%.'),
    );
    await expect(
      service.record(OWNER, CLIENT, { ...RECORD, markupBasisPoints: 500 }, NOW),
    ).rejects.toThrow(
      new BadRequestException('A pass-through at cost takes no markup.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a month after the India month, and accepts the current one', async () => {
    const { prisma, service } = setup();
    await expect(
      service.record(OWNER, CLIENT, { ...RECORD, month: '2026-11' }, NOW),
    ).rejects.toThrow(
      new BadRequestException("A month that has not started can't be billed."),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await expect(
      service.record(OWNER, CLIENT, { ...RECORD, month: '2026-10' }, NOW),
    ).resolves.toBeDefined();
  });

  it('is 404 for a client outside the caller scope, after the lock, and creates nothing', async () => {
    const { tx, service } = setup({ inScope: false });
    await expect(service.record(MANAGER, CLIENT, RECORD, NOW)).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(tx.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, { managerId: ME }] },
      select: { id: true },
    });
    expect(tx.staffingExtra.create).not.toHaveBeenCalled();
    expect(tx.staffingExtraChange.create).not.toHaveBeenCalled();
  });

  it('is 404 when the client row was archived (the lock finds nothing)', async () => {
    const { tx, service } = setup({ locked: false });
    await expect(service.record(OWNER, CLIENT, RECORD, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(tx.client.findFirst).not.toHaveBeenCalled();
    expect(tx.staffingExtra.create).not.toHaveBeenCalled();
  });

  it('refuses a person who is not deployed at the client, in the lookup under that client', async () => {
    const { tx, service } = setup();
    tx.employeeDeployment.findFirst.mockResolvedValue(null);
    await expect(
      service.record(OWNER, CLIENT, { ...RECORD, employeeId: EMP }, NOW),
    ).rejects.toThrow(
      new BadRequestException('That person is not deployed at this client.'),
    );
    expect(tx.employeeDeployment.findFirst).toHaveBeenCalledWith({
      where: { clientId: CLIENT, userId: EMP },
      select: { id: true },
    });
    expect(tx.staffingExtra.create).not.toHaveBeenCalled();
  });

  it('does not look up a deployment when no person is named', async () => {
    const { tx, service } = setup();
    await service.record(OWNER, CLIENT, RECORD, NOW);
    expect(tx.employeeDeployment.findFirst).not.toHaveBeenCalled();
  });

  it('writes the first day of the month, the caller and a RECORDED change row', async () => {
    const { tx, service } = setup();
    await service.record(ACCOUNTS, CLIENT, { ...RECORD, employeeId: EMP }, NOW);
    expect(tx.staffingExtra.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        month: new Date('2026-09-01T00:00:00Z'),
        kind: 'OVERTIME',
        description: 'Night shift',
        employeeId: EMP,
        costPaise: 12345,
        treatment: 'PASS_THROUGH',
        markupBasisPoints: null,
        pureAgent: false,
        createdById: ME,
      },
      select: { id: true },
    });
    expect(tx.staffingExtraChange.create).toHaveBeenCalledWith({
      data: {
        extraId: EXTRA,
        clientId: CLIENT,
        action: 'RECORDED',
        note: null,
        changedById: ME,
      },
      select: { id: true },
    });
  });

  it('stores a markup in basis points and a null person when none is named', async () => {
    const { tx, service } = setup();
    await service.record(
      OWNER,
      CLIENT,
      { ...RECORD, treatment: 'MARKUP', markupBasisPoints: 1250 },
      NOW,
    );
    const data = tx.staffingExtra.create.mock.calls[0]?.[0].data;
    expect(data.markupBasisPoints).toBe(1250);
    expect(data.employeeId).toBeNull();
  });
});

describe('StaffingExtrasService.approve', () => {
  const DTO = { approverName: 'Ravi', approvedOn: '2026-09-20', note: 'ok' };

  it('refuses a date after the India day before any transaction, and accepts the India day itself', async () => {
    const { prisma, tx, service } = setup();
    await expect(
      service.approve(
        OWNER,
        CLIENT,
        EXTRA,
        { ...DTO, approvedOn: '2026-10-15' },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException('The approval date can not be in the future.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    tx.staffingExtra.findFirst.mockResolvedValue({
      month: ROW.month,
      employeeId: null,
    });
    await expect(
      service.approve(
        OWNER,
        CLIENT,
        EXTRA,
        { ...DTO, approvedOn: '2026-10-14' },
        NOW,
      ),
    ).resolves.toBeDefined();
  });

  it("is 404 when the amount is not this client's", async () => {
    const { tx, service } = setup();
    tx.staffingExtra.findFirst.mockResolvedValue(null);
    await expect(
      service.approve(OWNER, CLIENT, EXTRA, DTO, NOW),
    ).rejects.toThrow(new NotFoundException('This amount was not found.'));
    expect(tx.staffingExtra.findFirst).toHaveBeenCalledWith({
      where: { id: EXTRA, clientId: CLIENT },
      select: { month: true, employeeId: true },
    });
    expect(tx.staffingExtra.updateMany).not.toHaveBeenCalled();
  });

  it('is 404 for a client outside the scope, before reading the amount', async () => {
    const { tx, service } = setup({ inScope: false });
    await expect(
      service.approve(MANAGER, CLIENT, EXTRA, DTO, NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.staffingExtra.findFirst).not.toHaveBeenCalled();
  });

  it("refuses a date before the amount's month, and accepts the first day", async () => {
    const { tx, service } = setup();
    tx.staffingExtra.findFirst.mockResolvedValue({
      month: ROW.month,
      employeeId: null,
    });
    await expect(
      service.approve(
        OWNER,
        CLIENT,
        EXTRA,
        { ...DTO, approvedOn: '2026-08-31' },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'The client can not have approved it before 2026-09, the month it is for.',
      ),
    );
    await expect(
      service.approve(
        OWNER,
        CLIENT,
        EXTRA,
        { ...DTO, approvedOn: '2026-09-01' },
        NOW,
      ),
    ).resolves.toBeDefined();
  });

  it('moves only a PENDING amount, writes the approval fields and a log row', async () => {
    const { tx, service } = setup();
    tx.staffingExtra.findFirst.mockResolvedValue({
      month: ROW.month,
      employeeId: null,
    });
    await service.approve(ACCOUNTS, CLIENT, EXTRA, DTO, NOW);
    expect(tx.staffingExtra.updateMany).toHaveBeenCalledWith({
      where: { id: EXTRA, clientId: CLIENT, status: 'PENDING' },
      data: {
        status: 'CLIENT_APPROVED',
        approverName: 'Ravi',
        approvedOn: new Date('2026-09-20T00:00:00Z'),
        approvalNote: 'ok',
        approvedAt: NOW,
        approvedById: ME,
      },
    });
    expect(tx.staffingExtraChange.create).toHaveBeenCalledWith({
      data: {
        extraId: EXTRA,
        clientId: CLIENT,
        action: 'CLIENT_APPROVED',
        note: 'Ravi: ok',
        changedById: ME,
      },
      select: { id: true },
    });
  });

  describe('when the step is not allowed', () => {
    function refused(found: unknown) {
      const m = setup();
      m.tx.staffingExtra.findFirst
        .mockResolvedValueOnce({ month: ROW.month, employeeId: null })
        .mockResolvedValueOnce(found);
      m.tx.staffingExtra.updateMany.mockResolvedValue({ count: 0 });
      return m;
    }

    it('is 409 already approved', async () => {
      const { tx, service } = refused({
        status: 'CLIENT_APPROVED',
        invoice: null,
      });
      await expect(
        service.approve(OWNER, CLIENT, EXTRA, DTO, NOW),
      ).rejects.toThrow(
        new ConflictException(
          'It can not be approved now: it is already approved.',
        ),
      );
      expect(tx.staffingExtraChange.create).not.toHaveBeenCalled();
    });

    it('is 409 naming the invoice that bills it', async () => {
      const { service } = refused({
        status: 'CLIENT_APPROVED',
        invoice: { number: 'FA/26-27/0004' },
      });
      await expect(
        service.approve(OWNER, CLIENT, EXTRA, DTO, NOW),
      ).rejects.toThrow(
        new ConflictException(
          'It is billed on invoice FA/26-27/0004. Void that invoice first.',
        ),
      );
    });

    it('is 409 cancelled already', async () => {
      const { service } = refused({ status: 'CANCELLED', invoice: null });
      await expect(
        service.approve(OWNER, CLIENT, EXTRA, DTO, NOW),
      ).rejects.toThrow(new ConflictException('It was cancelled already.'));
    });

    it('is 404 when the amount vanished between the update and the reason read', async () => {
      const { service } = refused(null);
      await expect(
        service.approve(OWNER, CLIENT, EXTRA, DTO, NOW),
      ).rejects.toThrow(new NotFoundException('This amount was not found.'));
    });
  });
});

describe('StaffingExtrasService.cancel', () => {
  it('cancels only an unbilled PENDING or CLIENT_APPROVED amount, with the reason and the caller', async () => {
    const { tx, service } = setup();
    await service.cancel(OWNER, CLIENT, EXTRA, 'entered twice', NOW);
    expect(tx.staffingExtra.updateMany).toHaveBeenCalledWith({
      where: {
        id: EXTRA,
        clientId: CLIENT,
        status: { in: ['PENDING', 'CLIENT_APPROVED'] },
        invoiceId: null,
      },
      data: {
        status: 'CANCELLED',
        cancelledAt: NOW,
        cancelledById: ME,
        cancelReason: 'entered twice',
      },
    });
    expect(tx.staffingExtraChange.create.mock.calls[0]?.[0].data).toEqual({
      extraId: EXTRA,
      clientId: CLIENT,
      action: 'CANCELLED',
      note: 'entered twice',
      changedById: ME,
    });
  });

  it('is 404 for a client outside the scope, before any update', async () => {
    const { tx, service } = setup({ inScope: false });
    await expect(
      service.cancel(MANAGER, CLIENT, EXTRA, 'x', NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.staffingExtra.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 'CANCELLED', invoice: null }, 'It was cancelled already.'],
    [
      { status: 'CLIENT_APPROVED', invoice: { number: 'FA/26-27/0009' } },
      'It is billed on invoice FA/26-27/0009. Void that invoice first.',
    ],
  ])('is 409 for %j', async (found, message) => {
    const { tx, service } = setup();
    tx.staffingExtra.updateMany.mockResolvedValue({ count: 0 });
    tx.staffingExtra.findFirst.mockResolvedValue(found);
    await expect(
      service.cancel(OWNER, CLIENT, EXTRA, 'x', NOW),
    ).rejects.toThrow(new ConflictException(message));
    expect(tx.staffingExtraChange.create).not.toHaveBeenCalled();
  });

  it("is 404 for an amount that is not this client's", async () => {
    const { tx, service } = setup();
    tx.staffingExtra.updateMany.mockResolvedValue({ count: 0 });
    tx.staffingExtra.findFirst.mockResolvedValue(null);
    await expect(
      service.cancel(OWNER, CLIENT, EXTRA, 'x', NOW),
    ).rejects.toThrow(new NotFoundException('This amount was not found.'));
  });
});

describe('StaffingExtrasService.billable', () => {
  it('selects the client-approved, unbilled amounts of the month, with no id filter by default', async () => {
    const { prisma, service } = setup();
    await service.billable(CLIENT, '2026-09');
    const args = prisma.staffingExtra.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({
      clientId: CLIENT,
      month: new Date('2026-09-01T00:00:00Z'),
      status: 'CLIENT_APPROVED',
      invoiceId: null,
    });
    expect(args.take).toBeUndefined();
    expect(args.orderBy).toEqual([
      { kind: 'asc' },
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('narrows to the ids and takes the bound it is given, on the transaction it is given', async () => {
    const { prisma, service } = setup();
    const other = {
      staffingExtra: { findMany: vi.fn().mockResolvedValue([]) },
    };
    await service.billable(CLIENT, '2026-09', other as never, 7, ['x1']);
    expect(prisma.staffingExtra.findMany).not.toHaveBeenCalled();
    const args = other.staffingExtra.findMany.mock.calls[0]?.[0];
    expect(args.where.id).toEqual({ in: ['x1'] });
    expect(args.take).toBe(7);
  });
});

describe('StaffingExtrasService.list', () => {
  const QUERY = { page: 2, pageSize: 10 };

  it('checks the client scope first and returns nothing read for a client out of scope', async () => {
    const { prisma, service } = setup({ inScope: false });
    await expect(service.list(MANAGER, CLIENT, QUERY)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, { managerId: ME }] },
      select: { id: true },
    });
    expect(prisma.staffingExtra.findMany).not.toHaveBeenCalled();
  });

  it('filters by month and status, newest month first, with count on the same where', async () => {
    const { prisma, service } = setup();
    prisma.staffingExtra.findMany.mockResolvedValue([ROW]);
    prisma.staffingExtra.count.mockResolvedValue(11);
    const out = await service.list(OWNER, CLIENT, {
      ...QUERY,
      month: '2026-09',
      status: 'PENDING',
    });
    const where = {
      clientId: CLIENT,
      month: new Date('2026-09-01T00:00:00Z'),
      status: 'PENDING',
    };
    const args = prisma.staffingExtra.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual(where);
    expect(args.orderBy).toEqual([
      { month: 'desc' },
      { createdAt: 'desc' },
      { id: 'desc' },
    ]);
    expect(args.skip).toBe(10);
    expect(args.take).toBe(10);
    expect(prisma.staffingExtra.count).toHaveBeenCalledWith({ where });
    expect(out.total).toBe(11);
    expect(out.page).toBe(2);
    expect(out.items[0]?.billedPaise).toBe(10000);
  });

  it('leaves the filters out when none are given', async () => {
    const { prisma, service } = setup();
    await service.list(ACCOUNTS, CLIENT, QUERY);
    expect(prisma.staffingExtra.findMany.mock.calls[0]?.[0].where).toEqual({
      clientId: CLIENT,
    });
  });
});

describe('StaffingExtrasService.changes', () => {
  it("lists the client's log with the actor and ISO times, newest first", async () => {
    const { prisma, service } = setup();
    prisma.staffingExtraChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        extraId: EXTRA,
        action: 'RECORDED',
        note: null,
        createdAt: new Date('2026-10-01T05:00:00Z'),
        changedBy: { id: ME, name: 'Deepa' },
      },
    ]);
    prisma.staffingExtraChange.count.mockResolvedValue(1);
    const out = await service.changes(OWNER, CLIENT, { page: 1, pageSize: 25 });
    const args = prisma.staffingExtraChange.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({ clientId: CLIENT });
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(out).toEqual({
      items: [
        {
          id: 'c1',
          extraId: EXTRA,
          action: 'RECORDED',
          note: null,
          createdAt: '2026-10-01T05:00:00.000Z',
          changedBy: { id: ME, name: 'Deepa' },
        },
      ],
      total: 1,
      page: 1,
      pageSize: 25,
    });
  });

  it('is 404 for a client outside the scope', async () => {
    const { prisma, service } = setup({ inScope: false });
    await expect(
      service.changes(MANAGER, CLIENT, { page: 1, pageSize: 25 }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.staffingExtraChange.findMany).not.toHaveBeenCalled();
  });
});

describe('StaffingExtrasService defaults', () => {
  it('reads at most one row per kind, ordered by kind, for the client', async () => {
    const { prisma, service } = setup();
    prisma.clientExtraDefault.findMany.mockResolvedValue([
      { kind: 'OVERTIME', treatment: 'PASS_THROUGH', markupBasisPoints: null },
    ]);
    const out = await service.defaults(OWNER, CLIENT);
    expect(prisma.clientExtraDefault.findMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
      select: { kind: true, treatment: true, markupBasisPoints: true },
      orderBy: { kind: 'asc' },
      take: STAFFING_EXTRA_KINDS.length,
    });
    expect(out.items).toHaveLength(1);
  });

  it('is 404 for a client outside the scope', async () => {
    const { prisma, service } = setup({ inScope: false });
    await expect(service.defaults(MANAGER, CLIENT)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.clientExtraDefault.findMany).not.toHaveBeenCalled();
  });

  it('upserts a pass-through default with no markup, under the lock', async () => {
    const { tx, service } = setup();
    await service.setDefault(OWNER, CLIENT, {
      kind: 'OVERTIME',
      treatment: 'PASS_THROUGH',
    });
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.clientExtraDefault.upsert).toHaveBeenCalledWith({
      where: { clientId_kind: { clientId: CLIENT, kind: 'OVERTIME' } },
      create: {
        clientId: CLIENT,
        kind: 'OVERTIME',
        treatment: 'PASS_THROUGH',
        markupBasisPoints: null,
      },
      update: { treatment: 'PASS_THROUGH', markupBasisPoints: null },
      select: { kind: true, treatment: true, markupBasisPoints: true },
    });
  });

  it('upserts a markup default with its basis points', async () => {
    const { tx, service } = setup();
    await service.setDefault(OWNER, CLIENT, {
      kind: 'INCENTIVE',
      treatment: 'MARKUP',
      markupBasisPoints: 500,
    });
    expect(tx.clientExtraDefault.upsert.mock.calls[0]?.[0].update).toEqual({
      treatment: 'MARKUP',
      markupBasisPoints: 500,
    });
  });

  it('refuses a pass-through default with a markup, and a markup default without one, before the transaction', async () => {
    const { prisma, service } = setup();
    await expect(
      service.setDefault(OWNER, CLIENT, {
        kind: 'OVERTIME',
        treatment: 'PASS_THROUGH',
        markupBasisPoints: 500,
      }),
    ).rejects.toThrow(
      new BadRequestException('A pass-through at cost takes no markup.'),
    );
    await expect(
      service.setDefault(OWNER, CLIENT, {
        kind: 'OVERTIME',
        treatment: 'MARKUP',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is 404 on a default for a client outside the scope, and writes nothing', async () => {
    const { tx, service } = setup({ inScope: false });
    await expect(
      service.setDefault(MANAGER, CLIENT, {
        kind: 'OVERTIME',
        treatment: 'PASS_THROUGH',
      }),
    ).rejects.toThrow(NotFoundException);
    expect(tx.clientExtraDefault.upsert).not.toHaveBeenCalled();
  });

  it("clears only that client's row for that kind", async () => {
    const { tx, service } = setup();
    await service.clearDefault(OWNER, CLIENT, 'OVERTIME');
    expect(tx.clientExtraDefault.deleteMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT, kind: 'OVERTIME' },
    });
  });

  it('does not clear a default of a client outside the scope', async () => {
    const { tx, service } = setup({ inScope: false });
    await expect(
      service.clearDefault(MANAGER, CLIENT, 'OVERTIME'),
    ).rejects.toThrow(NotFoundException);
    expect(tx.clientExtraDefault.deleteMany).not.toHaveBeenCalled();
  });
});
