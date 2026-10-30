import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CompanySettingsResponse } from './dto/company-settings.response.js';
import type { UpdateCompanySettingsDto } from './dto/update-company-settings.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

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
 * name, address, bank details, SAC, terms, signatory; T-518, D-098): one row, read by the Owner and
 * Accounts, written by the Owner. Invoices copy them when they are raised, so changing them never
 * rewrites an invoice that is already out.
 */
@Injectable()
export class CompanySettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<CompanySettingsResponse> {
    const row = await this.prisma.companySettings.findFirst({ select: SELECT });
    return row
      ? { ...row, updatedAt: row.updatedAt.toISOString() }
      : {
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
          updatedAt: null,
        };
  }

  /** Creates the row or replaces its values. The unique `singleton` column keeps it one row, also in a race. */
  async update(
    caller: Caller,
    dto: UpdateCompanySettingsDto,
  ): Promise<CompanySettingsResponse> {
    // A statutory field the body leaves out is `undefined`: Prisma leaves the column alone. One sent
    // null or empty is cleared.
    const values = {
      gstin: dto.gstin,
      state: dto.state,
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
      where: { singleton: true },
      create: { singleton: true, ...values },
      update: values,
      select: SELECT,
    });
    return { ...row, updatedAt: row.updatedAt.toISOString() };
  }
}
