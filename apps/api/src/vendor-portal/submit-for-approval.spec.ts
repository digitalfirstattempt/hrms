import { registrationDocumentsFor, type VendorType } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { submissionCheck } from './submit-for-approval.js';

type IdentityColumns = Partial<{
  aadhaarCipher: string;
  panCipher: string;
  companyPanCipher: string;
  bankAccountCipher: string;
  authorizedPersonName: string;
  bankName: string;
  ifsc: string;
  accountHolderName: string;
}>;

/** A vendor with every document of its type sent and the agreement accepted; only the identity row varies. */
function db(type: VendorType, identity: IdentityColumns | null) {
  const row =
    identity === null
      ? null
      : {
          aadhaarCipher: null,
          panCipher: null,
          companyPanCipher: null,
          bankAccountCipher: null,
          gstinCipher: null,
          panBlind: null,
          companyPanBlind: null,
          bankAccountBlind: null,
          authorizedPersonName: null,
          bankName: null,
          ifsc: null,
          accountHolderName: null,
          updatedAt: new Date(),
          ...identity,
        };
  return {
    vendorDocumentRequest: {
      findMany: vi.fn().mockResolvedValue(
        registrationDocumentsFor(type).map((d) => ({
          kind: d.kind,
          label: d.label,
        })),
      ),
    },
    vendorAgreementTerm: {
      findFirst: vi.fn().mockResolvedValue({ version: 1 }),
    },
    vendorAgreementAcceptance: {
      findFirst: vi.fn().mockResolvedValue({ version: 1 }),
    },
    vendorIdentity: { findUnique: vi.fn().mockResolvedValue(row) },
  };
}

const BANK = {
  bankAccountCipher: 'c',
  ifsc: 'HDFC0001234',
  accountHolderName: 'Deepa',
  bankName: 'Deepa Bank',
};

describe('submissionCheck identity readiness (T-2340, D-22340)', () => {
  it('needs a freelancer’s Aadhaar, PAN and bank details before it may submit', async () => {
    const none = await submissionCheck(
      db('FREELANCER', null) as never,
      'v1',
      'FREELANCER',
    );
    expect(none.identity).toEqual([
      { label: 'Aadhaar number', ready: false },
      { label: 'PAN', ready: false },
      { label: 'Bank account number', ready: false },
      { label: 'IFSC code', ready: false },
      { label: 'Account holder name', ready: false },
      { label: 'Bank name', ready: false },
    ]);
    expect(none.canSubmit).toBe(false);

    const all = await submissionCheck(
      db('FREELANCER', {
        aadhaarCipher: 'c',
        panCipher: 'c',
        ...BANK,
      }) as never,
      'v1',
      'FREELANCER',
    );
    expect(all.identity.every((i) => i.ready)).toBe(true);
    expect(all.canSubmit).toBe(true);
  });

  it('asks a staffing company for its PAN and its authorised person, not a freelancer’s set', async () => {
    const partial = await submissionCheck(
      db('AGENCY', { aadhaarCipher: 'c', panCipher: 'c', ...BANK }) as never,
      'v1',
      'AGENCY',
    );
    expect(partial.identity.filter((i) => !i.ready)).toEqual([
      { label: 'Company PAN', ready: false },
      { label: "Authorised person's name", ready: false },
    ]);
    expect(partial.canSubmit).toBe(false);

    const all = await submissionCheck(
      db('AGENCY', {
        companyPanCipher: 'c',
        authorizedPersonName: 'Deepa',
        aadhaarCipher: 'c',
        panCipher: 'c',
        ...BANK,
      }) as never,
      'v1',
      'AGENCY',
    );
    expect(all.canSubmit).toBe(true);
  });
});
