import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import { clientScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  StaffingExtrasService,
  toExtraResponse,
} from './staffing-extras.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const CLIENT = 'client1';
const accounts = {
  agencyId: AGENCY,
  id: 'acc1',
  role: 'ACCOUNTS' as const,
  reportsToId: null,
};
const manager = {
  agencyId: AGENCY,
  id: 'mgr1',
  role: 'MANAGER' as const,
  reportsToId: null,
};
/** 5 Nov 2026 India. */
const NOW = new Date('2026-11-05T06:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00Z`);

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'x1',
    month: d('2026-10-01'),
    kind: 'OVERTIME',
    description: 'Night shift',
    employee: { id: 'u1', name: 'Deepa' },
    costPaise: 10_001,
    treatment: 'MARKUP',
    markupBasisPoints: 1250,
    pureAgent: false,
    status: 'CLIENT_APPROVED',
    approverName: 'HR',
    approvedOn: d('2026-11-02'),
    approvalNote: 'ok',
    cancelledAt: null,
    cancelReason: null,
    invoice: null,
    createdBy: { id: 'acc1', name: 'A' },
    createdAt: new Date('2026-11-01T00:00:00Z'),
    ...over,
  };
}

function build() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    employeeDeployment: {
      findFirst: vi.fn().mockResolvedValue({ id: 'dep1' }),
    },
    staffingExtra: {
      create: vi.fn().mockResolvedValue({ id: 'x1' }),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    staffingExtraChange: {
      create: vi.fn().mockResolvedValue({ id: 'c1' }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    clientExtraDefault: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn().mockResolvedValue({}),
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
    svc: new StaffingExtrasService(prisma as unknown as PrismaService),
    tx,
    prisma,
  };
}

const query = { page: 1, pageSize: 20 };

describe('toExtraResponse', () => {
  it('rounds the markup to the nearest paisa and adds it to the cost', () => {
    const r = toExtraResponse(row() as never);
    // 10_001 * 12.5% = 1250.125 -> 1250
    expect(r.markupPaise).toBe(1250);
    expect(r.billedPaise).toBe(11_251);
    expect(r.month).toBe('2026-10-01');
    expect(r.approvedOn).toBe('2026-11-02');
    expect(r.cancelledAt).toBeNull();
    expect(r.createdAt).toBe('2026-11-01T00:00:00.000Z');
  });

  it('adds no markup to a pass-through and keeps null approval and cancelled dates', () => {
    const r = toExtraResponse(
      row({
        treatment: 'PASS_THROUGH',
        markupBasisPoints: null,
        approvedOn: null,
        cancelledAt: new Date('2026-11-03T00:00:00Z'),
      }) as never,
    );
    expect(r.markupPaise).toBe(0);
    expect(r.billedPaise).toBe(10_001);
    expect(r.approvedOn).toBeNull();
    expect(r.cancelledAt).toBe('2026-11-03T00:00:00.000Z');
  });
});

describe('StaffingExtrasService reads', () => {
  it('answers 404 when the client is outside the caller scope', async () => {
    const { svc, tx } = build();
    tx.client.findFirst.mockResolvedValue(null);
    await expect(svc.list(manager, CLIENT, query)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientScope(manager)] },
      select: { id: true },
    });
    await expect(svc.changes(manager, CLIENT, query)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(svc.defaults(manager, CLIENT)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lists a client month and status newest first with the same where for the count', async () => {
    const { svc, tx } = build();
    tx.staffingExtra.findMany.mockResolvedValue([row()]);
    tx.staffingExtra.count.mockResolvedValue(1);
    const page = await svc.list(accounts, CLIENT, {
      ...query,
      month: '2026-10',
      status: 'PENDING',
    });
    const where = {
      clientId: CLIENT,
      month: d('2026-10-01'),
      status: 'PENDING',
    };
    expect(tx.staffingExtra.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ month: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(tx.staffingExtra.count).toHaveBeenCalledWith({ where });
    expect(page.total).toBe(1);
    expect(page.items[0]?.billedPaise).toBe(11_251);
  });

  it('lists every month and status when no filter is given', async () => {
    const { svc, tx } = build();
    await svc.list(accounts, CLIENT, query);
    expect(tx.staffingExtra.count).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
    });
  });

  it('lists the change log with ISO times', async () => {
    const { svc, tx } = build();
    tx.staffingExtraChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        extraId: 'x1',
        action: 'RECORDED',
        note: null,
        createdAt: new Date('2026-11-01T00:00:00Z'),
        changedBy: { id: 'acc1', name: 'A' },
      },
    ]);
    tx.staffingExtraChange.count.mockResolvedValue(1);
    const page = await svc.changes(accounts, CLIENT, query);
    expect(page.items[0]?.createdAt).toBe('2026-11-01T00:00:00.000Z');
    expect(tx.staffingExtraChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId: CLIENT } }),
    );
  });

  it('lists the standing defaults', async () => {
    const { svc, tx } = build();
    tx.clientExtraDefault.findMany.mockResolvedValue([
      { kind: 'OVERTIME', treatment: 'MARKUP', markupBasisPoints: 500 },
    ]);
    await expect(svc.defaults(accounts, CLIENT)).resolves.toEqual({
      items: [{ kind: 'OVERTIME', treatment: 'MARKUP', markupBasisPoints: 500 }],
    });
    expect(tx.clientExtraDefault.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId: CLIENT }, take: 3 }),
    );
  });
});

describe('StaffingExtrasService defaults', () => {
  it('refuses a markup default with no markup', async () => {
    const { svc } = build();
    await expect(
      svc.setDefault(accounts, CLIENT, { kind: 'OVERTIME', treatment: 'MARKUP' }),
    ).rejects.toThrow('markup between 0.01% and 100%');
  });

  it('refuses a markup typed on a pass-through default', async () => {
    const { svc } = build();
    await expect(
      svc.setDefault(accounts, CLIENT, {
        kind: 'OVERTIME',
        treatment: 'PASS_THROUGH',
        markupBasisPoints: 100,
      }),
    ).rejects.toThrow('takes no markup');
  });

  it('upserts by client and kind under the client lock', async () => {
    const { svc, tx } = build();
    await svc.setDefault(accounts, CLIENT, {
      kind: 'OVERTIME',
      treatment: 'MARKUP',
      markupBasisPoints: 500,
    });
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.clientExtraDefault.upsert).toHaveBeenCalledWith({
      where: { clientId_kind: { clientId: CLIENT, kind: 'OVERTIME' } },
      create: {
        clientId: CLIENT,
        kind: 'OVERTIME',
        treatment: 'MARKUP',
        markupBasisPoints: 500,
      },
      update: { treatment: 'MARKUP', markupBasisPoints: 500 },
      select: { kind: true, treatment: true, markupBasisPoints: true },
    });
  });

  it('stores a null markup for a pass-through default', async () => {
    const { svc, tx } = build();
    await svc.setDefault(accounts, CLIENT, {
      kind: 'REIMBURSEMENT',
      treatment: 'PASS_THROUGH',
    });
    expect(tx.clientExtraDefault.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { treatment: 'PASS_THROUGH', markupBasisPoints: null },
      }),
    );
  });

  it('clears one kind only', async () => {
    const { svc, tx } = build();
    await svc.clearDefault(accounts, CLIENT, 'OVERTIME');
    expect(tx.clientExtraDefault.deleteMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT, kind: 'OVERTIME' },
    });
  });

  it('refuses to clear a default of a client outside the scope', async () => {
    const { svc, tx } = build();
    tx.client.findFirst.mockResolvedValue(null);
    await expect(
      svc.clearDefault(manager, CLIENT, 'OVERTIME'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.clientExtraDefault.deleteMany).not.toHaveBeenCalled();
  });
});

describe('StaffingExtrasService.record', () => {
  const base = {
    month: '2026-10',
    kind: 'OVERTIME' as const,
    description: 'Night shift',
    costPaise: 5000,
    treatment: 'PASS_THROUGH' as const,
  };

  it('refuses a bad treatment before opening a transaction', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.record(accounts, CLIENT, { ...base, treatment: 'MARKUP' }, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['an overtime', { kind: 'OVERTIME' as const, treatment: 'PASS_THROUGH' as const }],
    [
      'a marked-up reimbursement',
      {
        kind: 'REIMBURSEMENT' as const,
        treatment: 'MARKUP' as const,
        markupBasisPoints: 100,
      },
    ],
  ])('refuses a pure agent that is %s', async (_n, over) => {
    const { svc } = build();
    await expect(
      svc.record(accounts, CLIENT, { ...base, ...over, pureAgent: true }, NOW),
    ).rejects.toThrow('pure agent');
  });

  it('refuses a month that has not started, by the India date', async () => {
    const { svc } = build();
    await expect(
      svc.record(accounts, CLIENT, { ...base, month: '2026-12' }, NOW),
    ).rejects.toThrow('has not started');
    // 30 Nov 20:00 UTC is already 1 Dec in India, so December has started.
    await expect(
      svc.record(
        accounts,
        CLIENT,
        { ...base, month: '2026-12' },
        new Date('2026-11-30T20:00:00Z'),
      ),
    ).resolves.toBeDefined();
  });

  it('refuses a person who is not deployed at the client', async () => {
    const { svc, tx } = build();
    tx.employeeDeployment.findFirst.mockResolvedValue(null);
    await expect(
      svc.record(accounts, CLIENT, { ...base, employeeId: 'u9' }, NOW),
    ).rejects.toThrow('not deployed at this client');
    expect(tx.employeeDeployment.findFirst).toHaveBeenCalledWith({
      where: { clientId: CLIENT, userId: 'u9' },
      select: { id: true },
    });
    expect(tx.staffingExtra.create).not.toHaveBeenCalled();
  });

  it('writes the amount with the caller as creator and a RECORDED change row', async () => {
    const { svc, tx } = build();
    await svc.record(
      accounts,
      CLIENT,
      { ...base, employeeId: 'u1', pureAgent: false },
      NOW,
    );
    expect(tx.staffingExtra.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        month: d('2026-10-01'),
        kind: 'OVERTIME',
        description: 'Night shift',
        employeeId: 'u1',
        costPaise: 5000,
        treatment: 'PASS_THROUGH',
        markupBasisPoints: null,
        pureAgent: false,
        createdById: 'acc1',
      },
      select: { id: true },
    });
    expect(tx.staffingExtraChange.create).toHaveBeenCalledWith({
      data: {
        extraId: 'x1',
        clientId: CLIENT,
        action: 'RECORDED',
        note: null,
        changedById: 'acc1',
      },
      select: { id: true },
    });
  });

  it('allows a pure-agent reimbursement at cost, with no employee', async () => {
    const { svc, tx } = build();
    await svc.record(
      accounts,
      CLIENT,
      { ...base, kind: 'REIMBURSEMENT', pureAgent: true },
      NOW,
    );
    expect(tx.staffingExtra.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          pureAgent: true,
          employeeId: null,
          kind: 'REIMBURSEMENT',
        }),
      }),
    );
    expect(tx.employeeDeployment.findFirst).not.toHaveBeenCalled();
  });
});

describe('StaffingExtrasService.approve', () => {
  const dto = {
    approverName: 'HR',
    approvedOn: '2026-11-02',
    note: 'signed',
  };

  it('refuses an approval date after today (India)', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.approve(
        accounts,
        CLIENT,
        'x1',
        { ...dto, approvedOn: '2026-11-06' },
        NOW,
      ),
    ).rejects.toThrow('in the future');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 404 for an amount of another client', async () => {
    const { svc, tx } = build();
    tx.staffingExtra.findFirst.mockResolvedValue(null);
    await expect(
      svc.approve(accounts, CLIENT, 'x1', dto, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses an approval dated before the month it is for', async () => {
    const { svc, tx } = build();
    tx.staffingExtra.findFirst.mockResolvedValue({
      month: d('2026-10-01'),
      employeeId: null,
    });
    await expect(
      svc.approve(
        accounts,
        CLIENT,
        'x1',
        { ...dto, approvedOn: '2026-09-30' },
        NOW,
      ),
    ).rejects.toThrow('before 2026-10');
  });

  it('approves only a pending amount and logs the approver and note', async () => {
    const { svc, tx } = build();
    tx.staffingExtra.findFirst.mockResolvedValue({
      month: d('2026-10-01'),
      employeeId: null,
    });
    await svc.approve(accounts, CLIENT, 'x1', dto, NOW);
    expect(tx.staffingExtra.updateMany).toHaveBeenCalledWith({
      where: { id: 'x1', clientId: CLIENT, status: 'PENDING' },
      data: {
        status: 'CLIENT_APPROVED',
        approverName: 'HR',
        approvedOn: d('2026-11-02'),
        approvalNote: 'signed',
        approvedAt: NOW,
        approvedById: 'acc1',
      },
    });
    expect(tx.staffingExtraChange.create).toHaveBeenCalledWith({
      data: {
        extraId: 'x1',
        clientId: CLIENT,
        action: 'CLIENT_APPROVED',
        note: 'HR: signed',
        changedById: 'acc1',
      },
      select: { id: true },
    });
  });

  it.each([
    [{ status: 'CANCELLED', invoice: null }, 'It was cancelled already.'],
    [
      { status: 'CLIENT_APPROVED', invoice: null },
      'It can not be approved now: it is already approved.',
    ],
    [
      { status: 'PENDING', invoice: null },
      'It can not be approved now: it is waiting for the client.',
    ],
    [
      { status: 'CLIENT_APPROVED', invoice: { number: 'FA/26-27/0003' } },
      'It is billed on invoice FA/26-27/0003. Void that invoice first.',
    ],
  ])('explains why a lost approval is 409 (%j)', async (state, message) => {
    const { svc, tx } = build();
    tx.staffingExtra.findFirst
      .mockResolvedValueOnce({ month: d('2026-10-01'), employeeId: null })
      .mockResolvedValueOnce(state);
    tx.staffingExtra.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      svc.approve(accounts, CLIENT, 'x1', dto, NOW),
    ).rejects.toThrow(message);
  });

  it('answers 404 when the lost approval is for an amount that is gone', async () => {
    const { svc, tx } = build();
    tx.staffingExtra.findFirst
      .mockResolvedValueOnce({ month: d('2026-10-01'), employeeId: null })
      .mockResolvedValueOnce(null);
    tx.staffingExtra.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      svc.approve(accounts, CLIENT, 'x1', dto, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('StaffingExtrasService.cancel', () => {
  it('cancels a pending or approved unbilled amount with the reason', async () => {
    const { svc, tx } = build();
    await svc.cancel(accounts, CLIENT, 'x1', 'Client withdrew', NOW);
    expect(tx.staffingExtra.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'x1',
        clientId: CLIENT,
        status: { in: ['PENDING', 'CLIENT_APPROVED'] },
        invoiceId: null,
      },
      data: {
        status: 'CANCELLED',
        cancelledAt: NOW,
        cancelledById: 'acc1',
        cancelReason: 'Client withdrew',
      },
    });
    expect(tx.staffingExtraChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'CANCELLED',
        note: 'Client withdrew',
      }),
      select: { id: true },
    });
  });

  it('refuses an amount that is billed, naming the invoice', async () => {
    const { svc, tx } = build();
    tx.staffingExtra.updateMany.mockResolvedValue({ count: 0 });
    tx.staffingExtra.findFirst.mockResolvedValue({
      status: 'CLIENT_APPROVED',
      invoice: { number: 'FA/26-27/0009' },
    });
    await expect(
      svc.cancel(accounts, CLIENT, 'x1', 'why', NOW),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('answers "cancelled already" for a second cancel', async () => {
    const { svc, tx } = build();
    tx.staffingExtra.updateMany.mockResolvedValue({ count: 0 });
    tx.staffingExtra.findFirst.mockResolvedValue({
      status: 'CANCELLED',
      invoice: null,
    });
    await expect(
      svc.cancel(accounts, CLIENT, 'x1', 'why', NOW),
    ).rejects.toThrow('cancelled already');
  });

  it('words the refusal "cancelled" for a state it cannot explain further', async () => {
    const { svc, tx } = build();
    tx.staffingExtra.updateMany.mockResolvedValue({ count: 0 });
    tx.staffingExtra.findFirst.mockResolvedValue({
      status: 'PENDING',
      invoice: null,
    });
    await expect(
      svc.cancel(accounts, CLIENT, 'x1', 'why', NOW),
    ).rejects.toThrow('can not be cancelled now');
  });
});

describe('StaffingExtrasService.billable', () => {
  it('reads only client-approved, unbilled amounts of that month in a stable order', async () => {
    const { svc, tx } = build();
    await svc.billable(CLIENT, '2026-10');
    expect(tx.staffingExtra.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clientId: CLIENT,
          month: d('2026-10-01'),
          status: 'CLIENT_APPROVED',
          invoiceId: null,
        },
        orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        take: undefined,
      }),
    );
  });

  it('narrows to the named ids and takes a limit on a given client', async () => {
    const { svc, tx } = build();
    const other = { staffingExtra: { findMany: vi.fn().mockResolvedValue([]) } };
    await svc.billable(CLIENT, '2026-10', other as never, 5, ['a', 'b']);
    expect(other.staffingExtra.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: ['a', 'b'] } }),
        take: 5,
      }),
    );
    expect(tx.staffingExtra.findMany).not.toHaveBeenCalled();
  });
});
