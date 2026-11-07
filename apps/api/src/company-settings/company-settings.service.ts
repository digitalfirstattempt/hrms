import { Injectable } from '@nestjs/common';
import { gstStateName, panOfGstin } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { validationException } from '../common/validation-errors.js';
import { indiaDay } from '../common/date-only.js';
import { financialYearOf, invoiceNumber } from '../invoices/invoice-number.js';
import { missingCompanyDetails } from '../invoices/statutory.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CompanySettingsResponse } from './dto/company-settings.response.js';
import type { UpdateCompanySettingsDto } from './dto/update-company-settings.dto.js';

type Stored = {
  gstin: string;
  state: string;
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
  updatedAt: Date;
};

const EMPTY = {
  gstin: '',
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
};

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const SELECT = {
  gstin: true,
  state: true,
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
  updatedAt: true,
} as const;

/**
 * First Attempt's own GSTIN and state (T-501, D-038) and the statutory values an invoice prints (legal
 * name, address, bank details, SAC, terms, signatory; T-518, D-098): one row per agency (T-1500, D-780), read by the Owner and
 * Accounts, written by the Owner. Invoices copy them when they are raised, so changing them never
 * rewrites an invoice that is already out.
 */
@Injectable()
export class CompanySettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  async get(
    caller: Pick<Caller, 'agencyId'>,
    now: Date = new Date(),
  ): Promise<CompanySettingsResponse> {
    const row = await this.prisma.companySettings.findUnique({
      where: {
        agencyId_singleton: { agencyId: caller.agencyId, singleton: true },
      },
      select: SELECT,
    });
    return this.toResponse(caller.agencyId, row, now);
  }

  /**
   * Creates the row or replaces its values. The unique `singleton` column keeps it one row, also in a
   * race. The state must be the one the GSTIN's first two digits name (D-203): the same digits decide
   * CGST + SGST or IGST on every invoice.
   */
  async update(
    caller: Caller,
    dto: UpdateCompanySettingsDto,
    now: Date = new Date(),
  ): Promise<CompanySettingsResponse> {
    const stateCode = dto.gstin.slice(0, 2);
    const stateName = gstStateName(stateCode);
    if (!stateName) {
      throw validationException([
        {
          property: 'gstin',
          constraints: {
            gstinState: `The GSTIN starts with ${stateCode}, which is not a GST state code. Compare it with the GST certificate.`,
          },
        },
      ]);
    }
    if (dto.state.toLowerCase() !== stateName.toLowerCase()) {
      throw validationException([
        {
          property: 'state',
          constraints: {
            stateMatchesGstin: `The GSTIN starts with ${stateCode}, which is ${stateName}. Enter ${stateName} as the state, or check the GSTIN.`,
          },
        },
      ]);
    }
    // A statutory field the body leaves out is `undefined`: Prisma leaves the column alone. One sent
    // null or empty is cleared.
    const values = {
      gstin: dto.gstin,
      state: stateName,
      legalName: dto.legalName,
      address: dto.address,
      bankHolder: dto.bankHolder,
      bankName: dto.bankName,
      bankBranch: dto.bankBranch,
      bankAccountNumber: dto.bankAccountNumber,
      bankIfsc: dto.bankIfsc,
      sacCode: dto.sacCode,
      terms: dto.terms,
      signatoryName: dto.signatoryName,
      signatoryTitle: dto.signatoryTitle,
      updatedById: caller.id,
    };
    const row = await this.prisma.companySettings.upsert({
      where: {
        agencyId_singleton: { agencyId: caller.agencyId, singleton: true },
      },
      create: { agencyId: caller.agencyId, singleton: true, ...values },
      update: values,
      select: SELECT,
    });
    return this.toResponse(caller.agencyId, row, now);
  }

  /** The stored values plus what the API works out from them: the state code, the PAN, the rate, the prefix, the next number and what is missing. */
  private async toResponse(
    agencyId: string,
    row: Stored | null,
    now: Date,
  ): Promise<CompanySettingsResponse> {
    const gstRatePercent = Number(
      await this.settings.get('invoices.gstRatePercent', agencyId),
    );
    const numberPrefix = await this.settings.get(
      'invoices.numberPrefix',
      agencyId,
    );
    const financialYear = financialYearOf(indiaDay(now));
    const series = await this.prisma.invoiceSeries.findUnique({
      where: { agencyId_financialYear: { agencyId, financialYear } },
      select: { lastSeq: true },
    });
    const nextInvoiceNumber = invoiceNumber(
      financialYear,
      (series?.lastSeq ?? 0) + 1,
      numberPrefix,
    );
    const derived = {
      gstRatePercent,
      numberPrefix,
      nextInvoiceNumber,
    };
    if (!row) {
      return {
        gstin: null,
        state: null,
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
        stateCode: null,
        pan: null,
        ...derived,
        missing: ['GSTIN', 'state', ...missingCompanyDetails(EMPTY)],
        updatedAt: null,
      };
    }
    return {
      ...row,
      stateCode: row.gstin.slice(0, 2),
      pan: panOfGstin(row.gstin),
      ...derived,
      missing: missingCompanyDetails(row),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
