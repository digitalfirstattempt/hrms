import { requirementFee } from './selection-fee.js';

describe('requirementFee (D-038, T-2151)', () => {
  const fee = (
    own: number | null,
    client: number | null,
    commercialStatus: 'APPROVED' | 'PENDING' = 'APPROVED',
    approvalStatus = 'APPROVED',
  ) =>
    requirementFee({
      approvalStatus,
      commercialStatus,
      feePaise: own,
      client: { feePaise: client },
    });

  it('takes the approved job fee, even 0, over the client fee', () => {
    expect(fee(4_200_000, 3_600_000)).toBe(4_200_000);
    expect(fee(0, 3_600_000)).toBe(0);
  });

  it('takes the client fee with no job fee or one not approved, and null with neither', () => {
    expect(fee(null, 3_600_000)).toBe(3_600_000);
    expect(fee(4_200_000, 3_600_000, 'PENDING')).toBe(3_600_000);
    expect(fee(null, null)).toBeNull();
    expect(fee(4_200_000, null, 'PENDING')).toBeNull();
  });

  it('takes the client fee while the job itself is not released, as every other pricing does (T-2508)', () => {
    expect(fee(4_200_000, 3_600_000, 'APPROVED', 'NOT_SUBMITTED')).toBe(
      3_600_000,
    );
    expect(fee(4_200_000, null, 'APPROVED', 'PENDING')).toBeNull();
  });
});
