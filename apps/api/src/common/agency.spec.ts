import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { describe, expect, it } from 'vitest';
import { BOOTSTRAP_AGENCY_ID, inAgency, isPlatformOperator } from './agency.js';

const AGENCY = '11111111-2222-4333-8444-555555555555';

describe('inAgency', () => {
  it('binds to the caller agency only', () => {
    expect(inAgency({ agencyId: AGENCY })).toEqual({ agencyId: AGENCY });
  });

  it('ignores every other field on the caller', () => {
    const caller = { agencyId: AGENCY, role: 'BOSS', id: 'u1' };
    expect(inAgency(caller)).toEqual({ agencyId: AGENCY });
  });
});

describe('BOOTSTRAP_AGENCY_ID', () => {
  it('is the platform agency', () => {
    expect(BOOTSTRAP_AGENCY_ID).toBe(PLATFORM_AGENCY_ID);
  });
});

describe('isPlatformOperator', () => {
  it('is true for a platform-admin Owner of the platform agency', () => {
    expect(
      isPlatformOperator({
        agencyId: PLATFORM_AGENCY_ID,
        role: 'BOSS',
        platformAdmin: true,
      }),
    ).toBe(true);
  });

  it('is false without the flag, in another agency, or for another role', () => {
    expect(
      isPlatformOperator({ agencyId: PLATFORM_AGENCY_ID, role: 'BOSS' }),
    ).toBe(false);
    expect(
      isPlatformOperator({ agencyId: AGENCY, role: 'BOSS', platformAdmin: true }),
    ).toBe(false);
    expect(
      isPlatformOperator({
        agencyId: PLATFORM_AGENCY_ID,
        role: 'RECRUITER',
        platformAdmin: true,
      }),
    ).toBe(false);
  });
});
