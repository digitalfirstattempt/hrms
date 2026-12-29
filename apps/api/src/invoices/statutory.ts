import { BadRequestException } from '@nestjs/common';
import { panOfGstin, placeOfSupplyOf } from '@fa/shared';
import { amountInWords } from './amount-in-words.js';

/**
 * The statutory details on an invoice (T-518, D-098): copied when it is raised, so a later edit to the
 * company settings or the client never changes an issued invoice. Every field is null on an invoice
 * raised before T-518, whose PDF then prints without those lines.
 */
export type InvoiceStatutory = {
  companyName: string | null;
  companyAddress: string | null;
  companyPan: string | null;
  clientAddress: string | null;
  clientPan: string | null;
  placeOfSupply: string | null;
  sacCode: string | null;
  totalInWords: string | null;
  bankHolder: string | null;
  bankName: string | null;
  bankBranch: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  terms: string | null;
  signatoryName: string | null;
  signatoryTitle: string | null;
};

/** The invoice columns of `InvoiceStatutory`, for a Prisma `select`. */
export const STATUTORY_SELECT = {
  companyName: true,
  companyAddress: true,
  companyPan: true,
  clientAddress: true,
  clientPan: true,
  placeOfSupply: true,
  sacCode: true,
  totalInWords: true,
  bankHolder: true,
  bankName: true,
  bankBranch: true,
  bankAccountNumber: true,
  bankIfsc: true,
  terms: true,
  signatoryName: true,
  signatoryTitle: true,
} as const;

/** The `company_settings` columns a raise reads. */
export const COMPANY_STATUTORY_SELECT = {
  gstin: true,
  legalName: true,
  address: true,
  bankHolder: true,
  bankName: true,
  bankBranch: true,
  bankAccountNumber: true,
  bankIfsc: true,
  sacCode: true,
  terms: true,
  signatoryName: true,
  signatoryTitle: true,
} as const;

export type CompanyStatutorySource = {
  gstin: string;
  legalName: string | null;
  address: string | null;
  bankHolder: string | null;
  bankName: string | null;
  bankBranch: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  sacCode: string | null;
  terms: string | null;
  signatoryName: string | null;
  signatoryTitle: string | null;
};

export type ClientStatutorySource = {
  name: string;
  gstin: string;
  address: string | null;
};

/** The invoice's statutory fields as the API returns them: the columns, nothing worked out. */
export function toStatutory(row: InvoiceStatutory): InvoiceStatutory {
  return {
    companyName: row.companyName,
    companyAddress: row.companyAddress,
    companyPan: row.companyPan,
    clientAddress: row.clientAddress,
    clientPan: row.clientPan,
    placeOfSupply: row.placeOfSupply,
    sacCode: row.sacCode,
    totalInWords: row.totalInWords,
    bankHolder: row.bankHolder,
    bankName: row.bankName,
    bankBranch: row.bankBranch,
    bankAccountNumber: row.bankAccountNumber,
    bankIfsc: row.bankIfsc,
    terms: row.terms,
    signatoryName: row.signatoryName,
    signatoryTitle: row.signatoryTitle,
  };
}

function filled(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

/** What `company_settings` still lacks for an invoice, in the words the Owner sees in Settings. */
export function missingCompanyDetails(company: CompanyStatutorySource) {
  const missing: string[] = [];
  if (!filled(company.legalName)) missing.push('legal name');
  if (!filled(company.address)) missing.push('address');
  const bank = [
    ['account holder', company.bankHolder],
    ['bank name', company.bankName],
    ['bank branch', company.bankBranch],
    ['account number', company.bankAccountNumber],
    ['IFSC', company.bankIfsc],
  ] as const;
  for (const [label, value] of bank) {
    if (!filled(value)) missing.push(label);
  }
  if (!filled(company.sacCode)) missing.push('HSN/SAC code');
  return missing;
}

/**
 * The statutory details for an invoice being raised, copied from the company settings and the client
 * (T-518, D-098). The PANs and the place of supply come from the two GSTINs and the amount in words from
 * `totalPaise`; nothing is typed twice. A 400 names what is missing: the company's legal name, address,
 * bank details or HSN/SAC code (the Owner sets them in Settings), or the client's address.
 */
export function statutoryDetails(
  company: CompanyStatutorySource & { agency: { name: string } },
  client: ClientStatutorySource,
  totalPaise: number,
): InvoiceStatutory {
  const missing = missingCompanyDetails(company);
  if (missing.length > 0) {
    throw new BadRequestException(
      `Add ${company.agency.name}'s ${missing.join(', ')} in Settings (Company details) before raising an invoice. Only the Owner can.`,
    );
  }
  const clientAddress = filled(client.address);
  if (!clientAddress) {
    throw new BadRequestException(
      `Add ${client.name}'s address on the client before raising an invoice.`,
    );
  }
  return {
    companyName: filled(company.legalName),
    companyAddress: filled(company.address),
    companyPan: panOfGstin(company.gstin),
    clientAddress,
    clientPan: panOfGstin(client.gstin),
    placeOfSupply: placeOfSupplyOf(client.gstin),
    sacCode: filled(company.sacCode),
    totalInWords: amountInWords(totalPaise),
    bankHolder: filled(company.bankHolder),
    bankName: filled(company.bankName),
    bankBranch: filled(company.bankBranch),
    bankAccountNumber: filled(company.bankAccountNumber),
    bankIfsc: filled(company.bankIfsc),
    terms: filled(company.terms),
    signatoryName: filled(company.signatoryName),
    signatoryTitle: filled(company.signatoryTitle),
  };
}
