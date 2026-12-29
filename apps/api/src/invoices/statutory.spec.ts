import { BadRequestException } from '@nestjs/common';
import {
  type ClientStatutorySource,
  type CompanyStatutorySource,
  missingCompanyDetails,
  statutoryDetails,
} from './statutory.js';

const COMPANY: CompanyStatutorySource & { agency: { name: string } } = {
  agency: { name: 'First Attempt' },
  gstin: '27AAPFU0939F1ZV',
  legalName: 'Deepa Staffing Private Limited',
  address: '12 Test Road, Pune, Maharashtra 411001',
  bankHolder: 'Deepa Staffing Private Limited',
  bankName: 'Test Bank',
  bankBranch: 'Pune Main',
  bankAccountNumber: '000123456789',
  bankIfsc: 'TEST0000001',
  sacCode: '998512',
  terms: 'Payment within 30 days.',
  signatoryName: 'Deepa',
  signatoryTitle: 'Director',
};

const CLIENT: ClientStatutorySource = {
  name: 'Deepa Textiles',
  gstin: '29BBBBB1111B1Z6',
  address: '7 Sample Lane, Bengaluru',
};

describe('statutoryDetails', () => {
  it('copies the company values and derives the PANs, place of supply and words', () => {
    expect(statutoryDetails(COMPANY, CLIENT, 4_248_000)).toEqual({
      companyName: 'Deepa Staffing Private Limited',
      companyAddress: '12 Test Road, Pune, Maharashtra 411001',
      companyPan: 'AAPFU0939F',
      clientAddress: '7 Sample Lane, Bengaluru',
      clientPan: 'BBBBB1111B',
      placeOfSupply: 'Karnataka (29)',
      sacCode: '998512',
      totalInWords: 'Rupees Forty Two Thousand Four Hundred Eighty Only',
      bankHolder: 'Deepa Staffing Private Limited',
      bankName: 'Test Bank',
      bankBranch: 'Pune Main',
      bankAccountNumber: '000123456789',
      bankIfsc: 'TEST0000001',
      terms: 'Payment within 30 days.',
      signatoryName: 'Deepa',
      signatoryTitle: 'Director',
    });
  });

  it('trims the text and stores terms and signatory as null when they are empty', () => {
    const details = statutoryDetails(
      {
        ...COMPANY,
        legalName: '  Deepa Staffing  ',
        terms: '   ',
        signatoryName: null,
        signatoryTitle: '',
      },
      { ...CLIENT, address: '  7 Sample Lane  ' },
      100,
    );
    expect(details.companyName).toBe('Deepa Staffing');
    expect(details.clientAddress).toBe('7 Sample Lane');
    expect(details.terms).toBeNull();
    expect(details.signatoryName).toBeNull();
    expect(details.signatoryTitle).toBeNull();
  });

  it('names what the company settings lack', () => {
    const run = () =>
      statutoryDetails(
        { ...COMPANY, legalName: null, address: '', sacCode: ' ' },
        CLIENT,
        100,
      );
    expect(run).toThrow(BadRequestException);
    expect(run).toThrow(
      "Add First Attempt's legal name, address, HSN/SAC code in Settings",
    );
  });

  it('names a missing bank detail', () => {
    expect(() =>
      statutoryDetails({ ...COMPANY, bankIfsc: null }, CLIENT, 100),
    ).toThrow("First Attempt's IFSC in Settings");
  });

  it("names another agency's own name, not First Attempt (T-2508d)", () => {
    expect(() =>
      statutoryDetails(
        { ...COMPANY, agency: { name: 'Deepa Staffing' }, bankIfsc: null },
        CLIENT,
        100,
      ),
    ).toThrow(
      "Add Deepa Staffing's IFSC in Settings (Company details) before raising an invoice. Only the Owner can.",
    );
  });

  it('names the client when it has no address, as a missing GSTIN does', () => {
    expect(() =>
      statutoryDetails(COMPANY, { ...CLIENT, address: null }, 100),
    ).toThrow("Add Deepa Textiles's address on the client");
    expect(() =>
      statutoryDetails(COMPANY, { ...CLIENT, address: '  ' }, 100),
    ).toThrow(BadRequestException);
  });

  it('refuses the company before the client', () => {
    expect(() =>
      statutoryDetails(
        { ...COMPANY, sacCode: null },
        { ...CLIENT, address: null },
        100,
      ),
    ).toThrow('HSN/SAC code');
  });

  it('prints a state code that is not on the list as the code alone', () => {
    const details = statutoryDetails(
      COMPANY,
      { ...CLIENT, gstin: '55BBBBB1111B1Z6' },
      100,
    );
    expect(details.placeOfSupply).toBe('State code 55');
    expect(details.clientPan).toBe('BBBBB1111B');
  });
});

describe('missingCompanyDetails', () => {
  it('is empty for a complete company and ignores terms and signatory', () => {
    expect(missingCompanyDetails(COMPANY)).toEqual([]);
    expect(
      missingCompanyDetails({
        ...COMPANY,
        terms: null,
        signatoryName: null,
        signatoryTitle: null,
      }),
    ).toEqual([]);
  });

  it('lists every empty required value in the order Settings shows them', () => {
    expect(
      missingCompanyDetails({
        gstin: COMPANY.gstin,
        legalName: null,
        address: null,
        bankHolder: null,
        bankName: null,
        bankBranch: null,
        bankAccountNumber: null,
        bankIfsc: null,
        sacCode: null,
        terms: null,
        signatoryName: null,
        signatoryTitle: null,
      }),
    ).toEqual([
      'legal name',
      'address',
      'account holder',
      'bank name',
      'bank branch',
      'account number',
      'IFSC',
      'HSN/SAC code',
    ]);
  });
});
