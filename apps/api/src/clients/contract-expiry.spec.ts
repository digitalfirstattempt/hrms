import { addDays } from '../common/date-only.js';
import { contractEndsInDays } from './contract-expiry.js';

const TODAY = '2026-11-01';
/** The setting's default, `clients.contractAlertDays`. */
const ALERT = 7;
const day = (value: string | null) =>
  value ? new Date(`${value}T00:00:00.000Z`) : null;
const client = (endsOn: string | null, extra = {}) => ({
  status: 'ACTIVE' as const,
  archivedAt: null,
  contractEndsOn: day(endsOn),
  ...extra,
});

describe('contractEndsInDays (T-773)', () => {
  it.each([
    [0, 0],
    [1, 1],
    [6, 6],
    [7, 7],
  ])('a contract ending in %d days gives %d', (offset, expected) => {
    expect(
      contractEndsInDays(client(addDays(TODAY, offset)), TODAY, ALERT),
    ).toBe(expected);
  });

  it('gives null for a contract 8 days away, one already over and none', () => {
    expect(
      contractEndsInDays(client(addDays(TODAY, 8)), TODAY, ALERT),
    ).toBeNull();
    expect(
      contractEndsInDays(client(addDays(TODAY, -1)), TODAY, ALERT),
    ).toBeNull();
    expect(contractEndsInDays(client(null), TODAY, ALERT)).toBeNull();
  });

  it('gives null for a closed or archived client, and keeps on hold', () => {
    const soon = addDays(TODAY, 3);
    expect(
      contractEndsInDays(client(soon, { status: 'CLOSED' }), TODAY, ALERT),
    ).toBeNull();
    expect(
      contractEndsInDays(
        client(soon, { archivedAt: new Date() }),
        TODAY,
        ALERT,
      ),
    ).toBeNull();
    expect(
      contractEndsInDays(client(soon, { status: 'ON_HOLD' }), TODAY, ALERT),
    ).toBe(3);
  });
});

describe("contractEndsInDays with the Owner's window (T-791)", () => {
  it('follows the alert days it is given', () => {
    const in10 = client(addDays(TODAY, 10));
    expect(contractEndsInDays(in10, TODAY, 7)).toBeNull();
    expect(contractEndsInDays(in10, TODAY, 10)).toBe(10);
    expect(contractEndsInDays(in10, TODAY, 90)).toBe(10);
    expect(contractEndsInDays(client(addDays(TODAY, 4)), TODAY, 3)).toBeNull();
  });
});
