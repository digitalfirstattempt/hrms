import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  commercialTermsError,
  isStaffingFeeModel,
  quoteFee,
  staffingFee,
  type CommercialTerms,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import { monthEndOf, toDbDate } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { recordSnapshot, rulesJson, termsOf } from './client-commercial.js';
import type {
  ClientCommercialResponse,
  ClientCommercialSnapshotPage,
  ClientFeeQuoteResponse,
  ClientStaffingQuoteResponse,
} from './dto/client-commercial.response.js';
import type { SetClientCommercialDto } from './dto/set-client-commercial.dto.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

const TERMS_SELECT = {
  commercialModel: true,
  feePaise: true,
  feeBasisPoints: true,
  minFeePaise: true,
  feeBase: true,
  feeRules: true,
} satisfies Prisma.ClientSelect;

/** Only the fields the model reads are kept, so a stale slab list cannot ride along on a FLAT fee. */
function normalise(dto: SetClientCommercialDto): CommercialTerms {
  const { model } = dto;
  const flat =
    model === 'FLAT' ||
    model === 'MILESTONE' ||
    model === 'PER_HEAD' ||
    model === 'RETAINER';
  const rate =
    model === 'PERCENT_OF_CTC' || model === 'MARKUP' || model === 'COST_PLUS';
  const staffingBase = model === 'MARKUP' || model === 'COST_PLUS';
  return {
    model,
    feePaise: flat ? (dto.feePaise ?? null) : null,
    feeBasisPoints: rate ? (dto.feeBasisPoints ?? null) : null,
    minFeePaise: dto.minFeePaise ?? null,
    feeBase: staffingBase ? (dto.feeBase ?? null) : null,
    slabs: model === 'SLAB' ? (dto.slabs ?? []) : [],
    milestones: model === 'MILESTONE' ? (dto.milestones ?? []) : [],
  };
}

function same(a: CommercialTerms, b: CommercialTerms): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A client's commercial terms (T-893, F-160, D-267, D-268). They live on the `clients` row
 * (`feePaise` is still the flat amount, D-012); every change appends a `client_commercial_snapshots`
 * row in the same transaction, under the client's row lock. Reads follow `clientScope`; writes are
 * Owner and Manager (route rule), an archived client is read-only.
 */
@Injectable()
export class ClientCommercialService {
  constructor(private readonly prisma: PrismaService) {}

  async get(
    caller: Caller,
    clientId: string,
  ): Promise<ClientCommercialResponse> {
    const row = await this.prisma.client.findFirst({
      where: { AND: [{ id: clientId }, clientScope(caller)] },
      select: {
        ...TERMS_SELECT,
        commercialSnapshots: {
          select: { version: true },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
    return {
      ...termsOf(row),
      version: row.commercialSnapshots[0]?.version ?? 0,
    };
  }

  async set(
    caller: Caller,
    clientId: string,
    dto: SetClientCommercialDto,
  ): Promise<ClientCommercialResponse> {
    const next = normalise(dto);
    const problem = commercialTermsError(next);
    if (problem) throw new BadRequestException(problem);
    await this.editable(caller, clientId);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      // Scope was checked before the lock; the client may have moved to another manager since.
      await this.editable(caller, clientId, tx);
      const current = await tx.client.findUniqueOrThrow({
        where: { id: clientId },
        select: TERMS_SELECT,
      });
      if (same(termsOf(current), next)) return;
      await tx.client.update({
        where: { id: clientId },
        data: {
          commercialModel: next.model,
          feePaise: next.feePaise,
          feeBasisPoints: next.feeBasisPoints,
          minFeePaise: next.minFeePaise,
          feeBase: next.feeBase,
          feeRules: rulesJson(next) ?? Prisma.DbNull,
        },
      });
      await recordSnapshot(tx, clientId, caller.id);
    });
    return this.get(caller, clientId);
  }

  async history(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<ClientCommercialSnapshotPage> {
    await this.visible(caller, clientId);
    const where = { clientId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientCommercialSnapshot.findMany({
        where,
        select: {
          id: true,
          version: true,
          model: true,
          feePaise: true,
          feeBasisPoints: true,
          minFeePaise: true,
          feeBase: true,
          feeRules: true,
          createdAt: true,
          changedBy: { select: { id: true, name: true } },
        },
        orderBy: { version: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.clientCommercialSnapshot.count({ where }),
    ]);
    return {
      items: rows.map(({ feeRules, createdAt, ...row }) => {
        const terms = termsOf({ ...row, feeRules });
        return {
          id: row.id,
          version: row.version,
          model: row.model,
          feePaise: row.feePaise,
          feeBasisPoints: row.feeBasisPoints,
          minFeePaise: row.minFeePaise,
          feeBase: row.feeBase,
          slabs: terms.slabs,
          milestones: terms.milestones,
          changedBy: row.changedBy,
          createdAt: createdAt.toISOString(),
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** What the saved terms charge for a placement at `ctcPaise`; 400 when they cannot price it. */
  async quote(
    caller: Caller,
    clientId: string,
    ctcPaise: number,
  ): Promise<ClientFeeQuoteResponse> {
    const { version: _version, ...terms } = await this.get(caller, clientId);
    const quote = quoteFee(terms, ctcPaise);
    if (!quote) {
      throw new BadRequestException(
        'These terms cannot price this CTC. Set the fee first.',
      );
    }
    return quote;
  }

  /**
   * What the saved staffing terms charge for `month` (T-894, F-161, D-306): head count from the
   * client's deployments (T-897), costs from those people's live payslips. A person counts if they
   * were deployed and not on hold on any day of the month; a person without a payslip adds nothing
   * to the costs, which `payslipCount` shows. 400 when the terms are not a priceable staffing model.
   */
  async staffingQuote(
    caller: Caller,
    clientId: string,
    month: string,
  ): Promise<ClientStaffingQuoteResponse> {
    const { version: _version, ...terms } = await this.get(caller, clientId);
    if (!isStaffingFeeModel(terms.model)) {
      throw new BadRequestException(
        'Set a payroll staffing fee model first.',
      );
    }
    const first = toDbDate(`${month}-01`);
    const last = toDbDate(monthEndOf(`${month}-01`));
    const deployed = await this.prisma.employeeDeployment.findMany({
      where: {
        clientId,
        status: { not: 'ON_HOLD' },
        startsOn: { lte: last },
        OR: [{ endsOn: null }, { endsOn: { gte: first } }],
      },
      select: { userId: true },
      distinct: ['userId'],
    });
    const payslips = await this.prisma.payslip.findMany({
      where: {
        userId: { in: deployed.map((d) => d.userId) },
        month: first,
        weekStart: null,
        archivedAt: null,
      },
      select: {
        grossPaise: true,
        earningsPaise: true,
        unpaidLeavePaise: true,
        employerContributionsPaise: true,
      },
    });
    const costs = payslips.reduce(
      (sum, p) => ({
        grossPaise:
          sum.grossPaise + p.grossPaise + p.earningsPaise - p.unpaidLeavePaise,
        employerContributionsPaise:
          sum.employerContributionsPaise + p.employerContributionsPaise,
      }),
      { grossPaise: 0, employerContributionsPaise: 0 },
    );
    const quote = staffingFee(terms, deployed.length, costs);
    if (!quote) {
      throw new BadRequestException('These terms cannot price this month.');
    }
    return {
      month,
      headcount: deployed.length,
      payslipCount: payslips.length,
      ...costs,
      ...quote,
    };
  }

  private async visible(caller: Caller, clientId: string) {
    const row = await this.prisma.client.findFirst({
      where: { AND: [{ id: clientId }, clientScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }

  /** The client in the caller's scope and not archived, or 404. */
  private async editable(
    caller: Caller,
    clientId: string,
    db: Pick<Prisma.TransactionClient, 'client'> = this.prisma,
  ) {
    const row = await db.client.findFirst({
      where: {
        AND: [{ id: clientId }, { archivedAt: null }, clientScope(caller)],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }
}
