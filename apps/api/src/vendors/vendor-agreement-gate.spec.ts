import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  VENDOR_AGREEMENT_DEFAULT_VERSION,
  VENDOR_AGREEMENT_REQUIRED,
} from '@fa/shared';
import {
  agreementState,
  assertVendorAgreementCurrent,
  vendorAgreementStates,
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
      state: 'ACTIVE',
    });
  });

  it('is not accepted for a vendor with no acceptance at all (an old vendor)', async () => {
    const status = await vendorAgreementStatus(db(null, null), 'v');
    expect(status).toEqual({
      acceptedVersion: null,
      currentVersion: VENDOR_AGREEMENT_DEFAULT_VERSION,
      accepted: false,
      state: 'ACCEPTANCE_PENDING',
    });
  });

  it('is not accepted once a newer version is published', async () => {
    const status = await vendorAgreementStatus(db(2, 1), 'v');
    expect(status.accepted).toBe(false);
    expect(status.acceptedVersion).toBe(1);
    expect(status.currentVersion).toBe(2);
    expect(status.state).toBe('REACCEPTANCE_PENDING');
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

describe('agreementState (T-1742)', () => {
  it('is Active when the version in force is accepted or newer', () => {
    expect(agreementState(2, 2)).toBe('ACTIVE');
    expect(agreementState(3, 2)).toBe('ACTIVE');
  });
  it('is Acceptance pending when nothing was ever accepted', () => {
    expect(agreementState(null, 1)).toBe('ACCEPTANCE_PENDING');
  });
  it('is Re-acceptance pending when only an older version was accepted', () => {
    expect(agreementState(1, 2)).toBe('REACCEPTANCE_PENDING');
  });
});

describe('vendorAgreementStates (T-1742)', () => {
  it('maps every id asked for, with one grouped read, and moves to Active on acceptance', async () => {
    const groupBy = vi.fn();
    const handle = {
      vendorAgreementTerm: {
        findFirst: vi.fn(() => Promise.resolve({ version: 2 })),
      },
      vendorAgreementAcceptance: { groupBy },
    } as never;
    groupBy.mockResolvedValueOnce([{ vendorId: 'a', _max: { version: 1 } }]);
    const before = await vendorAgreementStates(handle, ['a', 'b']);
    expect(before.get('a')).toBe('REACCEPTANCE_PENDING');
    expect(before.get('b')).toBe('ACCEPTANCE_PENDING');
    groupBy.mockResolvedValueOnce([{ vendorId: 'a', _max: { version: 2 } }]);
    const after = await vendorAgreementStates(handle, ['a']);
    expect(after.get('a')).toBe('ACTIVE');
    expect(groupBy).toHaveBeenCalledTimes(2);
  });
});
