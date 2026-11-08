import { describe, expect, it } from 'vitest';
import { planAdvanceOffset } from './advance-offset.js';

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
