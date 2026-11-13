import { offsetAdvancesAgainstInvoice, planAdvanceOffset } from './advance-offset.js';

describe('planAdvanceOffset', () => {
  it('covers what is owed from the oldest advance first, never more than it holds', () => {
    expect(planAdvanceOffset(1000, [{ id: 'a', balancePaise: 400 }, { id: 'b', balancePaise: 900 }])).toEqual([
      { depositId: 'a', amountPaise: 400 },
      { depositId: 'b', amountPaise: 600 },
    ]);
  });

  it('stops once nothing is owed, skips an empty advance and plans nothing for no debt or no advance', () => {
    expect(planAdvanceOffset(300, [{ id: 'a', balancePaise: 500 }, { id: 'b', balancePaise: 500 }])).toEqual([{ depositId: 'a', amountPaise: 300 }]);
    expect(planAdvanceOffset(300, [{ id: 'a', balancePaise: 0 }, { id: 'b', balancePaise: 200 }])).toEqual([{ depositId: 'b', amountPaise: 200 }]);
    expect(planAdvanceOffset(0, [{ id: 'a', balancePaise: 500 }])).toEqual([]);
    expect(planAdvanceOffset(500, [])).toEqual([]);
  });
});

describe('offsetAdvancesAgainstInvoice', () => {
  const args = { clientId: 'c1', invoiceId: 'i1', invoiceDay: '2026-11-13', userId: 'acc' };

  function tx(locked: { id: string }[], invoice = { number: 'FA/26-27/0001', totalPaise: 10_000, settledPaise: 1_000 }, sums: { depositId: string; _sum: { deltaPaise: number | null } }[] = []) {
    return {
      $queryRaw: vi.fn().mockResolvedValue(locked),
      invoice: { findUniqueOrThrow: vi.fn().mockResolvedValue(invoice), update: vi.fn() },
      clientDepositEntry: { groupBy: vi.fn().mockResolvedValue(sums), createMany: vi.fn() },
    };
  }

  it('does nothing when the client has no open auto-offset advance that is still in date', async () => {
    const t = tx([]);
    expect(await offsetAdvancesAgainstInvoice(t as never, args)).toBe(0);
    expect(t.invoice.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(t.$queryRaw.mock.calls[0].includes('c1')).toBe(true);
    expect(t.$queryRaw.mock.calls[0].includes('2026-11-13')).toBe(true);
  });

  it('does nothing for an invoice that owes nothing, and when the advances hold nothing', async () => {
    const paid = tx([{ id: 'd1' }], { number: 'N', totalPaise: 1000, settledPaise: 1000 });
    expect(await offsetAdvancesAgainstInvoice(paid as never, args)).toBe(0);
    expect(paid.clientDepositEntry.groupBy).not.toHaveBeenCalled();
    const empty = tx([{ id: 'd1' }], undefined, [{ depositId: 'd1', _sum: { deltaPaise: null } }]);
    expect(await offsetAdvancesAgainstInvoice(empty as never, args)).toBe(0);
    expect(empty.clientDepositEntry.createMany).not.toHaveBeenCalled();
    expect(empty.invoice.update).not.toHaveBeenCalled();
  });

  it('writes one negative OFFSET ledger row per advance and raises the invoice settled amount by the total, in the caller transaction', async () => {
    const t = tx([{ id: 'd1' }, { id: 'd2' }], undefined, [{ depositId: 'd1', _sum: { deltaPaise: 4_000 } }, { depositId: 'd2', _sum: { deltaPaise: 9_000 } }]);
    const total = await offsetAdvancesAgainstInvoice(t as never, args);
    expect(total).toBe(9_000);
    const rows = t.clientDepositEntry.createMany.mock.calls[0][0].data;
    expect(rows.map((r: { depositId: string; deltaPaise: number }) => [r.depositId, r.deltaPaise])).toEqual([['d1', -4_000], ['d2', -5_000]]);
    expect(rows[0]).toMatchObject({ kind: 'OFFSET', invoiceId: 'i1', createdById: 'acc', occurredOn: new Date('2026-11-13T00:00:00.000Z') });
    expect(rows[0].note).toContain('FA/26-27/0001');
    expect(t.invoice.update).toHaveBeenCalledWith({ where: { id: 'i1' }, data: { settledPaise: { increment: 9_000 } } });
  });
});
