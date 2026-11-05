import { describe, expect, it } from 'vitest';
import { entryDelta, reversalDelta } from './deposit-rules.js';

describe('deposit ledger signs', () => {
  it('adds a receipt and takes away offsets, refunds and forfeits', () => {
    expect(entryDelta('RECEIVED', 500)).toBe(500);
    expect(entryDelta('OFFSET', 500)).toBe(-500);
    expect(entryDelta('REFUND', 500)).toBe(-500);
    expect(entryDelta('FORFEIT', 500)).toBe(-500);
  });

  it('reverses with the opposite sign', () => {
    expect(reversalDelta(500)).toBe(-500);
    expect(reversalDelta(-500)).toBe(500);
  });
});
