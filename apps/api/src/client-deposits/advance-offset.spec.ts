import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import {
  offsetAdvancesAgainstInvoice,
  planAdvanceOffset,
} from './advance-offset.js';

describe('planAdvanceOffset', () => {
  const advances = [
    { id: 'a', balancePaise: 300 },
    { id: 'b', balancePaise: 500 },
  ];
  it('uses the oldest advance first and runs on into the next', () => {
    expect(planAdvanceOffset(600, advances)).toEqual([
      { depositId: 'a', amountPaise: 300 },
      { depositId: 'b', amountPaise: 300 },
    ]);
  });
  it('never offsets more than is owed', () => {
    expect(planAdvanceOffset(100, advances)).toEqual([
      { depositId: 'a', amountPaise: 100 },
    ]);
  });
  it('stops when the advances run out', () => {
    expect(planAdvanceOffset(5000, advances)).toEqual([
      { depositId: 'a', amountPaise: 300 },
      { depositId: 'b', amountPaise: 500 },
    ]);
  });
  it('skips an empty advance and owes nothing offset when nothing is owed', () => {
    expect(
      planAdvanceOffset(50, [{ id: 'z', balancePaise: 0 }, ...advances]),
    ).toEqual([{ depositId: 'a', amountPaise: 50 }]);
    expect(planAdvanceOffset(0, advances)).toEqual([]);
  });
});

describe('planAdvanceOffset edges', () => {
  const advances = [
    { id: 'a', balancePaise: 300 },
    { id: 'b', balancePaise: 500 },
  ];
  it('offsets nothing for a zero, negative or empty case', () => {
    expect(planAdvanceOffset(-50, advances)).toEqual([]);
    expect(planAdvanceOffset(1000, [])).toEqual([]);
  });
  it('takes one advance in full when the owed amount equals its balance', () => {
    expect(planAdvanceOffset(300, advances)).toEqual([
      { depositId: 'a', amountPaise: 300 },
    ]);
  });
  it('skips a negative balance', () => {
    expect(
      planAdvanceOffset(200, [{ id: 'n', balancePaise: -100 }, ...advances]),
    ).toEqual([{ depositId: 'a', amountPaise: 200 }]);
  });
  it('skips a zero advance in the middle and still uses later ones', () => {
    expect(
      planAdvanceOffset(400, [
        advances[0]!,
        { id: 'z', balancePaise: 0 },
        advances[1]!,
      ]),
    ).toEqual([
      { depositId: 'a', amountPaise: 300 },
      { depositId: 'b', amountPaise: 100 },
    ]);
  });
  it('takes exactly one paisa when one paisa is owed', () => {
    expect(planAdvanceOffset(1, [{ id: 'a', balancePaise: 5 }])).toEqual([
      { depositId: 'a', amountPaise: 1 },
    ]);
  });
});

describe('offsetAdvancesAgainstInvoice', () => {
  const args = {
    clientId: 'c1',
    invoiceId: 'inv1',
    invoiceDay: '2026-12-03',
    userId: 'u1',
  };
  function build(opts: {
    locked: { id: string }[];
    invoice?: { number: string; totalPaise: number; settledPaise: number };
    sums?: { depositId: string; _sum: { deltaPaise: number | null } }[];
  }) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue(opts.locked),
      invoice: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(opts.invoice),
        update: vi.fn(),
      },
      clientDepositEntry: {
        groupBy: vi.fn().mockResolvedValue(opts.sums ?? []),
        createMany: vi.fn(),
      },
    };
    return tx;
  }
  const run = (tx: ReturnType<typeof build>) =>
    offsetAdvancesAgainstInvoice(
      tx as unknown as Prisma.TransactionClient,
      args,
    );

  it('returns 0 and reads nothing when no advance is locked', async () => {
    const tx = build({ locked: [] });
    expect(await run(tx)).toBe(0);
    expect(tx.invoice.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(tx.clientDepositEntry.createMany).not.toHaveBeenCalled();
  });

  it('returns 0 for an invoice already paid in full', async () => {
    const tx = build({
      locked: [{ id: 'a' }],
      invoice: { number: 'INV-1', totalPaise: 10000, settledPaise: 10000 },
    });
    expect(await run(tx)).toBe(0);
    expect(tx.clientDepositEntry.groupBy).not.toHaveBeenCalled();
    expect(tx.clientDepositEntry.createMany).not.toHaveBeenCalled();
    expect(tx.invoice.update).not.toHaveBeenCalled();
  });

  it('writes nothing when the advances hold nothing', async () => {
    const tx = build({
      locked: [{ id: 'a' }],
      invoice: { number: 'INV-1', totalPaise: 5000, settledPaise: 0 },
      sums: [],
    });
    expect(await run(tx)).toBe(0);
    expect(tx.clientDepositEntry.createMany).not.toHaveBeenCalled();
    expect(tx.invoice.update).not.toHaveBeenCalled();
  });

  it('treats a null ledger sum as an empty advance', async () => {
    const tx = build({
      locked: [{ id: 'a' }],
      invoice: { number: 'INV-1', totalPaise: 5000, settledPaise: 0 },
      sums: [{ depositId: 'a', _sum: { deltaPaise: null } }],
    });
    expect(await run(tx)).toBe(0);
  });

  it('offsets in lock order, writes one OFFSET row per advance and settles the invoice', async () => {
    const tx = build({
      locked: [{ id: 'a' }, { id: 'b' }],
      invoice: { number: 'INV-0042', totalPaise: 10000, settledPaise: 0 },
      sums: [
        { depositId: 'a', _sum: { deltaPaise: 3000 } },
        { depositId: 'b', _sum: { deltaPaise: 9000 } },
      ],
    });
    expect(await run(tx)).toBe(10000);
    expect(tx.invoice.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'inv1' },
      select: { number: true, totalPaise: true, settledPaise: true },
    });
    expect(tx.clientDepositEntry.groupBy).toHaveBeenCalledWith({
      by: ['depositId'],
      where: { depositId: { in: ['a', 'b'] } },
      _sum: { deltaPaise: true },
    });
    const day = new Date('2026-12-03T00:00:00.000Z');
    expect(tx.clientDepositEntry.createMany).toHaveBeenCalledWith({
      data: [
        {
          depositId: 'a',
          kind: 'OFFSET',
          deltaPaise: -3000,
          occurredOn: day,
          invoiceId: 'inv1',
          note: `Offset automatically against INV-0042 (${formatRupees(3000)})`,
          createdById: 'u1',
        },
        {
          depositId: 'b',
          kind: 'OFFSET',
          deltaPaise: -7000,
          occurredOn: day,
          invoiceId: 'inv1',
          note: `Offset automatically against INV-0042 (${formatRupees(7000)})`,
          createdById: 'u1',
        },
      ],
    });
    expect(tx.invoice.update).toHaveBeenCalledWith({
      where: { id: 'inv1' },
      data: { settledPaise: { increment: 10000 } },
    });
  });

  it('only offsets what is still owed on a part-settled invoice', async () => {
    const tx = build({
      locked: [{ id: 'a' }],
      invoice: { number: 'INV-1', totalPaise: 10000, settledPaise: 9000 },
      sums: [{ depositId: 'a', _sum: { deltaPaise: 5000 } }],
    });
    expect(await run(tx)).toBe(1000);
    expect(tx.invoice.update).toHaveBeenCalledWith({
      where: { id: 'inv1' },
      data: { settledPaise: { increment: 1000 } },
    });
  });

  it('locks only open, auto-offset advances of the client not expired on the invoice day', async () => {
    const tx = build({ locked: [] });
    await run(tx);
    const [strings, ...values] = tx.$queryRaw.mock.calls[0] as [
      string[],
      ...unknown[],
    ];
    const sql = strings.join('?');
    expect(values).toEqual(['c1', '2026-12-03']);
    expect(sql).toContain(`"clientId" = ?`);
    expect(sql).toContain(`"kind" = 'ADVANCE'`);
    expect(sql).toContain(`"status" = 'OPEN'`);
    expect(sql).toContain(`"autoOffset" = true`);
    expect(sql).toContain(`"expiresOn" IS NULL OR "expiresOn" >= ?::date`);
    expect(sql).toContain('MIN(e."occurredOn")');
    expect(sql).toContain('"createdAt", "id" FOR UPDATE');
  });
});
