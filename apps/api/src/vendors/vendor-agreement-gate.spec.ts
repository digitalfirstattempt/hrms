import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  VENDOR_AGREEMENT_DEFAULT_VERSION,
  VENDOR_AGREEMENT_REQUIRED,
} from '@fa/shared';
import {
  assertVendorAgreementCurrent,
  vendorAgreementStatus,
} from './vendor-agreement-gate.js';

function db(published: number | null, accepted: number | null) {
  return {
    vendorAgreementTerm: {
      findFirst: vi.fn(() =>
        Promise.resolve(published === null ? null : { version: published }),
      ),
    },
    vendorAgreementAcceptance: {
      findFirst: vi.fn(() =>
        Promise.resolve(accepted === null ? null : { version: accepted }),
      ),
    },
  } as never;
}

describe('vendorAgreementStatus', () => {
  it('is accepted when the latest accepted version is the one in force', async () => {
    expect(await vendorAgreementStatus(db(3, 3), 'v')).toEqual({
      acceptedVersion: 3,
      currentVersion: 3,
      accepted: true,
    });
  });

  it('is not accepted for a vendor with no acceptance at all (an old vendor)', async () => {
    const status = await vendorAgreementStatus(db(null, null), 'v');
    expect(status).toEqual({
      acceptedVersion: null,
      currentVersion: VENDOR_AGREEMENT_DEFAULT_VERSION,
      accepted: false,
    });
  });

  it('is not accepted once a newer version is published', async () => {
    const status = await vendorAgreementStatus(db(2, 1), 'v');
    expect(status.accepted).toBe(false);
    expect(status.acceptedVersion).toBe(1);
    expect(status.currentVersion).toBe(2);
  });
});

describe('assertVendorAgreementCurrent', () => {
  it('passes for a vendor on the version in force', async () => {
    await expect(
      assertVendorAgreementCurrent(db(1, 1), 'v'),
    ).resolves.toBeUndefined();
  });

  it('refuses an old vendor with the required sentence', async () => {
    const error = await assertVendorAgreementCurrent(db(null, null), 'v').catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      VENDOR_AGREEMENT_REQUIRED,
    );
  });

  it('refuses a vendor whose version is old after a new one is published', async () => {
    await expect(assertVendorAgreementCurrent(db(2, 1), 'v')).rejects.toThrow(
      ConflictException,
    );
  });
});
