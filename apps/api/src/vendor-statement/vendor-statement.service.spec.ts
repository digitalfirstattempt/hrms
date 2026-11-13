import { BadRequestException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import {
  vendorPayoutScope,
  vendorScope,
  vendorTicketScope,
} from '../common/data-scope.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PayoutForecastService } from '../vendor-payouts/payout-forecast.service.js';
import { statementCsv } from './statement-csv.js';
import { VendorStatementService } from './vendor-statement.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const accounts = { agencyId: AGENCY, id: 'acc1', role: 'ACCOUNTS' as const };
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const };
const VENDOR = { id: 'v1', code: 5, name: 'Acme Staffing' };
const d = (day: string) => new Date(`${day}T00:00:00Z`);
const cand = { id: 'c1', code: 7, name: 'Deepa' };

function payout(over: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    code: 12,
    amountPaise: 100_000,
    adjustmentPaise: 0,
    status: 'DUE',
    cancelledReason: null,
    payments: [] as object[],
    adjustments: [] as object[],
    liabilities: [] as object[],
    updatedAt: new Date('2026-10-20T00:00:00Z'),
    joining: {
      joiningDate: d('2026-10-01'),
      submission: { candidate: cand },
    },
    events: [] as object[],
    ...over,
  };
}

function build() {
  const tx = {
    vendorPayout: { findMany: vi.fn().mockResolvedValue([]) },
    submission: { findMany: vi.fn().mockResolvedValue([]) },
    joining: { findMany: vi.fn().mockResolvedValue([]) },
    vendorTicket: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const prisma = {
    vendor: { findFirst: vi.fn().mockResolvedValue(VENDOR) },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const forecasts = {
    forecast: vi.fn().mockResolvedValue({
      totals: { count: 3, expectedPaise: 90_000, unpricedCount: 1, extra: 'x' },
    }),
  };
  const svc = new VendorStatementService(
    prisma as unknown as PrismaService,
    forecasts as unknown as PayoutForecastService,
  );
  return { svc, tx, prisma, forecasts };
}

const q = (over: object = {}) => ({ page: 1, pageSize: 50, ...over });

describe('VendorStatementService.statement', () => {
  it('refuses a to date before the from date with 400, before reading anything', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.statement(accounts, 'v1', q({ from: '2026-10-10', to: '2026-10-09' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.vendor.findFirst).not.toHaveBeenCalled();
  });

  it('accepts a one-day range', async () => {
    const { svc } = build();
    await expect(
      svc.statement(accounts, 'v1', q({ from: '2026-10-10', to: '2026-10-10' })),
    ).resolves.toBeDefined();
  });

  it('answers 404 for a vendor outside the caller scope', async () => {
    const { svc, prisma } = build();
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(svc.statement(manager, 'v1', q())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'v1' }, vendorScope(manager)] },
      select: { id: true, code: true, name: true },
    });
  });

  it('scopes payouts and tickets to the caller and reads submissions and joinings of the vendor candidates only', async () => {
    const { svc, tx } = build();
    await svc.statement(manager, 'v1', q());
    const payoutArgs = tx.vendorPayout.findMany.mock.calls[0]![0] as {
      where: unknown;
      take: number;
    };
    expect(payoutArgs.where).toEqual({
      AND: [{ vendorId: 'v1' }, vendorPayoutScope(manager)],
    });
    expect(payoutArgs.take).toBe(500);
    expect(
      (tx.submission.findMany.mock.calls[0]![0] as { where: unknown }).where,
    ).toEqual({ AND: [LIVE_SUBMISSION, { candidate: { vendorId: 'v1' } }] });
    expect(
      (tx.joining.findMany.mock.calls[0]![0] as { where: unknown }).where,
    ).toEqual({
      AND: [JOINED_JOINING, { submission: { candidate: { vendorId: 'v1' } } }],
    });
    expect(
      (tx.vendorTicket.findMany.mock.calls[0]![0] as { where: unknown }).where,
    ).toEqual({ AND: [{ vendorId: 'v1' }, vendorTicketScope(manager)] });
  });

  it('limits submissions and tickets to the India days of the range and joinings to its dates', async () => {
    const { svc, tx } = build();
    await svc.statement(
      accounts,
      'v1',
      q({ from: '2026-10-01', to: '2026-10-31' }),
    );
    const createdAt = {
      gte: new Date('2026-09-30T18:30:00Z'),
      lt: new Date('2026-10-31T18:30:00Z'),
    };
    expect(
      (tx.submission.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } })
        .where.AND[2],
    ).toEqual({ createdAt });
    expect(
      (tx.vendorTicket.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } })
        .where.AND[2],
    ).toEqual({ createdAt });
    expect(
      (tx.joining.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } })
        .where.AND[2],
    ).toEqual({ joiningDate: { gte: d('2026-10-01'), lte: d('2026-10-31') } });
  });

  it('puts only the given end of an open range into the filters', async () => {
    const { svc, tx } = build();
    await svc.statement(accounts, 'v1', q({ from: '2026-10-01' }));
    expect(
      (tx.submission.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } })
        .where.AND[2],
    ).toEqual({ createdAt: { gte: new Date('2026-09-30T18:30:00Z') } });
    const b = build();
    await b.svc.statement(accounts, 'v1', q({ to: '2026-10-31' }));
    expect(
      (b.tx.joining.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } })
        .where.AND[2],
    ).toEqual({ joiningDate: { lte: d('2026-10-31') } });
  });

  it('turns payouts, adjustments, payments with TDS, a claw-back and its recovery into signed ledger lines', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([
      payout({
        adjustments: [
          {
            id: 'a1',
            amountPaise: -5_000,
            reason: 'Held back',
            createdAt: new Date('2026-10-05T20:00:00Z'),
          },
        ],
        liabilities: [
          {
            id: 'l1',
            clawbackPaise: 10_000,
            decidedAt: new Date('2026-10-08T05:00:00Z'),
            recoveredAt: new Date('2026-10-12T05:00:00Z'),
            reason: 'DROPOUT',
          },
          {
            id: 'l2',
            clawbackPaise: null,
            decidedAt: new Date('2026-10-09T05:00:00Z'),
            recoveredAt: null,
            reason: 'REPLACED',
          },
        ],
        payments: [
          {
            id: 'pay1',
            amountPaise: 60_000,
            tdsPaise: 6_000,
            paidOn: d('2026-10-15'),
            reference: 'UTR1',
          },
          {
            id: 'pay2',
            amountPaise: 10_000,
            tdsPaise: 0,
            paidOn: d('2026-10-16'),
            reference: null,
          },
        ],
      }),
    ]);
    const page = await svc.statement(accounts, 'v1', q());
    expect(page.items.map((l) => [l.date, l.kind, l.amountPaise === null ? null : l.amountPaise + 0, l.balancePaise])).toEqual([
      ['2026-10-01', 'EARNING', 100_000, 100_000],
      // 20:00 UTC on 5 Oct is already 6 Oct in India
      ['2026-10-06', 'ADJUSTMENT', -5_000, 95_000],
      ['2026-10-08', 'LIABILITY', -10_000, 85_000],
      ['2026-10-09', 'LIABILITY', 0, 85_000],
      ['2026-10-12', 'RECOVERY', 10_000, 95_000],
      ['2026-10-15', 'TDS', -6_000, 89_000],
      ['2026-10-15', 'PAYMENT', -54_000, 35_000],
      ['2026-10-16', 'PAYMENT', -10_000, 25_000],
    ]);
    const liability = page.items.find((l) => l.kind === 'LIABILITY');
    // the vendor-facing label, never the staff note
    expect(liability?.detail).toBe('Candidate dropped out');
    expect(page.totals).toMatchObject({
      earningsPaise: 100_000,
      deductionsPaise: 5_000 + 10_000 + 6_000 - 10_000 + 0,
      paidPaise: 64_000,
      closingPaise: 25_000,
    });
    expect(page.items.find((l) => l.kind === 'PAYMENT')?.detail).toBe('UTR1');
  });

  it('dates a cancellation by its cancel event, falling back to the last update, and takes back what was owed', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([
      payout({
        id: 'pa',
        status: 'CANCELLED',
        cancelledReason: 'Client withdrew',
        adjustmentPaise: -20_000,
        events: [{ createdAt: new Date('2026-10-10T05:00:00Z') }],
      }),
      payout({
        id: 'pb',
        code: 13,
        status: 'CANCELLED',
        cancelledReason: null,
        events: [],
        updatedAt: new Date('2026-10-22T05:00:00Z'),
      }),
    ]);
    const page = await svc.statement(accounts, 'v1', q());
    const cancels = page.items.filter((l) => l.kind === 'CANCELLATION');
    expect(cancels.map((l) => [l.date, l.amountPaise, l.detail])).toEqual([
      ['2026-10-10', -80_000, 'Client withdrew'],
      ['2026-10-22', -100_000, null],
    ]);
  });

  it('adds submission, joining and ticket lines with their detail and reference codes', async () => {
    const { svc, tx } = build();
    tx.submission.findMany.mockResolvedValue([
      {
        id: 's1',
        createdAt: new Date('2026-10-02T05:00:00Z'),
        candidate: cand,
        requirement: { title: 'Java Dev', client: { name: 'Acme' } },
      },
    ]);
    tx.joining.findMany.mockResolvedValue([
      { id: 'j1', joiningDate: d('2026-10-03'), submission: { candidate: cand } },
    ]);
    tx.vendorTicket.findMany.mockResolvedValue([
      {
        id: 't1',
        code: 9,
        subject: 'Wrong amount',
        status: 'IN_REVIEW',
        createdAt: new Date('2026-10-04T05:00:00Z'),
        candidate: null,
      },
    ]);
    const page = await svc.statement(accounts, 'v1', q());
    expect(page.items.map((l) => [l.kind, l.code, l.detail, l.amountPaise])).toEqual([
      ['SUBMISSION', null, 'Java Dev, Acme', null],
      ['JOINING', null, null, null],
      ['TICKET', 9, 'Wrong amount (In review)', null],
    ]);
    expect(page.totals).toMatchObject({
      submissionsCount: 1,
      joiningsCount: 1,
      ticketsCount: 1,
    });
  });

  it('pages the lines, counts them all and passes the forecast figures through', async () => {
    const { svc, tx, forecasts } = build();
    tx.joining.findMany.mockResolvedValue(
      ['01', '02', '03'].map((day) => ({
        id: `j${day}`,
        joiningDate: d(`2026-10-${day}`),
        submission: { candidate: cand },
      })),
    );
    const page = await svc.statement(
      accounts,
      'v1',
      q({ page: 2, pageSize: 2 }),
    );
    expect(page.total).toBe(3);
    expect(page.items.map((l) => l.date)).toEqual(['2026-10-03']);
    expect(page.forecast).toEqual({
      count: 3,
      expectedPaise: 90_000,
      unpricedCount: 1,
    });
    expect(forecasts.forecast).toHaveBeenCalledWith(accounts, {
      vendorId: 'v1',
      page: 1,
      pageSize: 1,
    });
    expect(page.from).toBeNull();
    expect(page.to).toBeNull();
  });

  it('reads a long history in id-ordered batches of 500 and never in one query', async () => {
    const { svc, tx } = build();
    const many = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `j${String(from + i).padStart(5, '0')}`,
        joiningDate: d('2026-10-01'),
        submission: { candidate: cand },
      }));
    tx.joining.findMany
      .mockResolvedValueOnce(many(0, 500))
      .mockResolvedValueOnce(many(500, 2));
    const page = await svc.statement(accounts, 'v1', q());
    expect(page.total).toBe(502);
    expect(tx.joining.findMany).toHaveBeenCalledTimes(2);
    expect(tx.joining.findMany.mock.calls[1]![0]).toMatchObject({
      take: 500,
      skip: 1,
      cursor: { id: 'j00499' },
    });
  });

  it('opens with the balance of the money lines before the from date', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([payout()]);
    const page = await svc.statement(accounts, 'v1', q({ from: '2026-10-02' }));
    expect(page.items).toEqual([]);
    expect(page.totals.openingPaise).toBe(100_000);
    expect(page.totals.closingPaise).toBe(100_000);
  });
});

describe('VendorStatementService.exportCsv', () => {
  it('names the file by vendor code and the range, open ends as start and today', async () => {
    const { svc } = build();
    const open = await svc.exportCsv(accounts, 'v1', q());
    expect(open.fileName).toBe('vendor-statement-VEN-0005-start-to-today.csv');
    const closed = await svc.exportCsv(
      accounts,
      'v1',
      q({ from: '2026-10-01', to: '2026-10-31' }),
    );
    expect(closed.fileName).toBe(
      'vendor-statement-VEN-0005-2026-10-01-to-2026-10-31.csv',
    );
    expect(closed.csv.startsWith('﻿Date,Type')).toBe(true);
  });

  it('refuses a range with more than 5000 lines with 400', async () => {
    const { svc, tx } = build();
    const rows = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `j${String(from + i).padStart(6, '0')}`,
        joiningDate: d('2026-10-01'),
        submission: { candidate: cand },
      }));
    for (let i = 0; i < 10; i++) {
      tx.joining.findMany.mockResolvedValueOnce(rows(i * 500, 500));
    }
    tx.joining.findMany.mockResolvedValueOnce(rows(5000, 1));
    await expect(svc.exportCsv(accounts, 'v1', q())).rejects.toThrow(
      'more than 5000 lines',
    );
  });

  it('allows exactly 5000 lines', async () => {
    const { svc, tx } = build();
    const rows = (from: number) =>
      Array.from({ length: 500 }, (_, i) => ({
        id: `j${String(from + i).padStart(6, '0')}`,
        joiningDate: d('2026-10-01'),
        submission: { candidate: cand },
      }));
    for (let i = 0; i < 10; i++) {
      tx.joining.findMany.mockResolvedValueOnce(rows(i * 500));
    }
    tx.joining.findMany.mockResolvedValueOnce([]);
    await expect(svc.exportCsv(accounts, 'v1', q())).resolves.toBeDefined();
  });
});

describe('statementCsv cells', () => {
  const totals = {
    submissionsCount: 0,
    joiningsCount: 0,
    ticketsCount: 0,
    openingPaise: 1_050,
    earningsPaise: 0,
    deductionsPaise: 0,
    paidPaise: 0,
    closingPaise: 5,
  };

  it('leaves candidate, reference and amount empty when a line has none, and prefixes tickets with VTK', () => {
    const csv = statementCsv(
      [
        {
          key: 'SUBMISSION:s1',
          date: '2026-10-02',
          kind: 'SUBMISSION',
          candidate: null,
          code: null,
          detail: 'Java Dev, Acme',
          amountPaise: null,
          balancePaise: 1_050,
        },
        {
          key: 'TICKET:t1',
          date: '2026-10-03',
          kind: 'TICKET',
          candidate: { id: 'c1', code: 7, name: 'Deepa' },
          code: 9,
          detail: null,
          amountPaise: null,
          balancePaise: 1_050,
        },
      ],
      totals,
      null,
    );
    expect(csv.split('\r\n')).toEqual([
      '﻿Date,Type,Candidate,Reference,Detail,Amount (INR),Balance (INR)',
      ',Opening balance,,,,,10.50',
      '2026-10-02,Submitted,,,"Java Dev, Acme",,10.50',
      '2026-10-03,Ticket,Deepa (CAND-0007),VTK-0009,,,10.50',
      ',Closing balance,,,,,0.05',
      '',
    ]);
  });
});
