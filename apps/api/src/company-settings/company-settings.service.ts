import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CompanySettingsResponse } from './dto/company-settings.response.js';
import type { UpdateCompanySettingsDto } from './dto/update-company-settings.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const SELECT = { gstin: true, state: true, updatedAt: true } as const;

/**
 * First Attempt's own GSTIN and state (T-501, D-038): one row, read by the Owner and Accounts,
 * written by the Owner. Invoices copy the GSTIN when they are raised, so changing it never
 * rewrites an invoice that is already out.
 */
@Injectable()
export class CompanySettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<CompanySettingsResponse> {
    const row = await this.prisma.companySettings.findFirst({ select: SELECT });
    return row
      ? { ...row, updatedAt: row.updatedAt.toISOString() }
      : { gstin: null, state: null, updatedAt: null };
  }

  /** Creates the row or replaces its values. The unique `singleton` column keeps it one row, also in a race. */
  async update(
    caller: Caller,
    dto: UpdateCompanySettingsDto,
  ): Promise<CompanySettingsResponse> {
    const row = await this.prisma.companySettings.upsert({
      where: { singleton: true },
      create: {
        singleton: true,
        gstin: dto.gstin,
        state: dto.state,
        updatedById: caller.id,
      },
      update: { gstin: dto.gstin, state: dto.state, updatedById: caller.id },
      select: SELECT,
    });
    return { ...row, updatedAt: row.updatedAt.toISOString() };
  }
}
