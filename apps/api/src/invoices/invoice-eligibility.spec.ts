import {
  evaluateEligibility,
  type EligibilityFacts,
} from './invoice-eligibility.js';

const TODAY = '2026-10-13';

const facts = (over: Partial<EligibilityFacts> = {}): EligibilityFacts => ({
  name: 'Deepa',
  sameClient: true,
  confirmed: true,
  kind: 'JOINING',
  joiningDate: '2026-09-01',
  billableFrom: '2026-09-01',
  feePaise: 1_000_000,
  clientStatus: 'ACTIVE',
  invoicedOn: null,
  ...over,
});

const codes = (over: Partial<EligibilityFacts>) =>
  evaluateEligibility(facts(over), TODAY).map((f) => f.code);

describe('evaluateEligibility', () => {
  it('passes a confirmed, matured, priced, active, unbilled joining', () => {
    expect(codes({})).toEqual([]);
  });

  it('passes on the very day the billing period ends', () => {
    expect(codes({ billableFrom: TODAY })).toEqual([]);
  });

  it('fails every condition at once, in the order of the checks', () => {
    expect(
      codes({
        sameClient: false,
        confirmed: false,
        joiningDate: '2026-10-20',
        feePaise: null,
        clientStatus: 'CLOSED',
        invoicedOn: 'FA/26-27/0001',
      }),
    ).toEqual([
      'WRONG_CLIENT',
      'NOT_CONFIRMED',
      'JOINING_DATE_NOT_REACHED',
      'FEE_NOT_AGREED',
      'CLIENT_NOT_ACTIVE',
      'ALREADY_INVOICED',
    ]);
  });

  it('names the open billing period once the joining date has passed', () => {
    const [failure] = evaluateEligibility(
      facts({ billableFrom: '2026-11-12' }),
      TODAY,
    );
    expect(failure).toEqual({
      code: 'BILLING_PERIOD_OPEN',
      severity: 'SOFT',
      message:
        'Deepa can be billed from 12 Nov 2026, when the billing period ends.',
    });
  });

  it('treats a zero fee as a missing fee, and a selection that never was selected as not confirmed', () => {
    expect(codes({ feePaise: 0 })).toEqual(['FEE_NOT_AGREED']);
    expect(
      codes({
        kind: 'SELECTION',
        joiningDate: null,
        billableFrom: null,
        confirmed: false,
      }),
    ).toEqual(['NOT_CONFIRMED']);
  });

  it('marks hard and soft as the registry says', () => {
    const severity = (over: Partial<EligibilityFacts>) =>
      evaluateEligibility(facts(over), TODAY)[0]?.severity;
    expect(severity({ invoicedOn: 'X' })).toBe('HARD');
    expect(severity({ clientStatus: 'ON_HOLD' })).toBe('SOFT');
  });
});
