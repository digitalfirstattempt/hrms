import { describe, expect, it } from 'vitest';
import {
  agreementOn,
  effectiveTerms,
  type AgreementVersion,
  type StandardTerms,
} from './commercial-terms.js';

const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const version = (
  n: number,
  from: string,
  over: Partial<AgreementVersion> = {},
): AgreementVersion => ({
  id: `v${n}`,
  version: n,
  effectiveFrom: day(from),
  payoutKind: 'FLAT',
  payoutBasisPoints: null,
  payoutFlatPaise: 500_000,
  payoutDays: 30,
  replacementDays: 90,
  requireClientPaid: true,
  minSeatDays: null,
  ...over,
});
const standard: StandardTerms = {
  payoutKind: 'PERCENT_OF_CTC',
  payoutBasisPoints: 800,
  payoutFlatPaise: null,
  payoutDays: 45,
  replacementDays: 60,
};

describe('agreementOn', () => {
  const versions = [version(2, '2026-09-01'), version(1, '2026-01-01')];

  it('is null before the first version starts', () => {
    expect(agreementOn(versions, '2025-12-31')).toBeNull();
  });

  it('takes the version that starts on the day', () => {
    expect(agreementOn(versions, '2026-01-01')?.id).toBe('v1');
    expect(agreementOn(versions, '2026-09-01')?.id).toBe('v2');
  });

  it('takes the latest version that has started, whatever the list order', () => {
    expect(agreementOn(versions, '2026-08-31')?.id).toBe('v1');
    expect(agreementOn(versions, '2027-01-01')?.id).toBe('v2');
    expect(agreementOn([...versions].reverse(), '2027-01-01')?.id).toBe('v2');
  });

  it('is null for no versions', () => {
    expect(agreementOn([], '2026-05-05')).toBeNull();
  });
});

describe('effectiveTerms', () => {
  it('falls back to the standard terms when no version covers the day', () => {
    expect(
      effectiveTerms(standard, [version(1, '2026-06-01')], '2026-05-31'),
    ).toEqual({
      ...standard,
      agreementId: null,
      agreementVersion: null,
      requireClientPaid: true,
      minSeatDays: null,
    });
  });

  it('replaces the whole set from the version, replacement period included', () => {
    const t = effectiveTerms(
      standard,
      [version(1, '2026-01-01', { replacementDays: null })],
      '2026-05-31',
    );
    expect(t).toMatchObject({
      agreementId: 'v1',
      agreementVersion: 1,
      payoutKind: 'FLAT',
      payoutBasisPoints: null,
      payoutFlatPaise: 500_000,
      payoutDays: 30,
      replacementDays: null,
    });
  });
});
