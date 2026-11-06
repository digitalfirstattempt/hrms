import { invoiceBridge } from './dispute-totals.js';

const adds = (b: ReturnType<typeof invoiceBridge>) =>
  b.billedPaise - b.creditedPaise - b.paidPaise - b.voidedPaise;

describe('invoiceBridge (T-1171, D-590)', () => {
  it('splits what settled into credit notes and the rest, and adds up to what is owed', () => {
    const b = invoiceBridge(
      { status: 'ISSUED', totalPaise: 118_000, settledPaise: 53_000 },
      23_600,
    );
    expect(b).toEqual({
      billedPaise: 118_000,
      creditedPaise: 23_600,
      paidPaise: 29_400,
      voidedPaise: 0,
      owedPaise: 65_000,
    });
    expect(adds(b)).toBe(b.owedPaise);
  });

  it('owes everything when nothing settled', () => {
    const b = invoiceBridge(
      { status: 'ISSUED', totalPaise: 50_000, settledPaise: 0 },
      0,
    );
    expect(b.owedPaise).toBe(50_000);
    expect(adds(b)).toBe(50_000);
  });

  it('owes nothing once settled in full', () => {
    const b = invoiceBridge(
      { status: 'ISSUED', totalPaise: 50_000, settledPaise: 50_000 },
      50_000,
    );
    expect(b.owedPaise).toBe(0);
    expect(adds(b)).toBe(0);
  });

  it('shows what a void invoice stopped asking for, so it still adds up to 0', () => {
    const b = invoiceBridge(
      { status: 'VOID', totalPaise: 50_000, settledPaise: 10_000 },
      0,
    );
    expect(b.voidedPaise).toBe(40_000);
    expect(b.owedPaise).toBe(0);
    expect(adds(b)).toBe(0);
  });
});
