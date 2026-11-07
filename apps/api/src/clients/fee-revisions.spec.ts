import { describe, expect, it } from 'vitest';
import {
  decidablePendingRevision,
  effectiveFromError,
  endsOnBefore,
} from './fee-revisions.js';

describe('effectiveFromError', () => {
  it('accepts today and later', () => {
    expect(effectiveFromError('2026-11-05', '2026-11-05')).toBeNull();
    expect(effectiveFromError('2027-01-01', '2026-11-05')).toBeNull();
  });

  it('refuses a day already gone', () => {
    expect(effectiveFromError('2026-11-04', '2026-11-05')).toMatch(/past/);
  });
});

describe('endsOnBefore', () => {
  it('is the day before the next revision starts', () => {
    expect(endsOnBefore('2026-12-01')).toBe('2026-11-30');
    expect(endsOnBefore('2027-01-01')).toBe('2026-12-31');
  });

  it('is null while nothing follows', () => {
    expect(endsOnBefore(null)).toBeNull();
  });

  it('is before the start when a later revision starts the same day', () => {
    expect(endsOnBefore('2026-11-05')).toBe('2026-11-04');
  });
});

describe('decidablePendingRevision', () => {
  const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';

  it("leaves out a Manager's own requests", () => {
    expect(
      decidablePendingRevision({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'MANAGER',
      }),
    ).toEqual({
      AND: [{ status: 'PENDING' }, { requestedById: { not: ME } }],
    });
  });

  it("keeps the Owner's own requests", () => {
    expect(
      decidablePendingRevision({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'BOSS',
      }),
    ).toEqual({
      AND: [{ status: 'PENDING' }, {}],
    });
  });
});
