import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { commercialEditRows } from './client-commercial-edits.js';
import {
  applyBillingMinimum,
  commercialTermsError,
  ignoredMinimumNote,
  isStaffingFeeModel,
  quoteFee,
  staffingFeeParts,
  type CommercialTerms,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import {
  daysBetween,
  fromDbDate,
  addDays,
  indiaDay,
  monthEndOf,
  toDbDate,
} from '../common/date-only.js';
import { personShares, type PersonShare } from './staffing-days.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { agreementPricingFor } from './agreement-pricing.js';
import { normaliseTerms, sameTerms, termsOf } from './client-commercial.js';
import type {
  ClientCommercialResponse,
  ClientCommercialSnapshotPage,
  ClientFeeQuoteResponse,
  ClientStaffingQuoteResponse,
} from './dto/client-commercial.response.js';
import type { SetClientCommercialDto } from './dto/set-client-commercial.dto.js';
import { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import {
  FeeRevisionsService,
  MODEL_CHANGE_IN_MONTH,
} from './fee-revisions.service.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const TERMS_SELECT = {
  commercialModel: true,
  feePaise: true,
  feeBasisPoints: true,
  minFeePaise: true,
  feeBase: true,
  feeRules: true,
} satisfies Prisma.ClientSelect;

/** The terms columns whose change leaves a `client_commercial_edits` row (T-1914); slabs and instalments are in the snapshot history. */
const COMMERCIAL_TERM_FIELDS = [
  'commercialModel',
  'feePaise',
  'feeBasisPoints',
  'minFeePaise',
  'feeBase',
] as const;

/**
 * A client's commercial terms (T-893, F-160, D-267, D-268). They live on the `clients` row
 * (`feePaise` is still the flat amount, D-012); every change appends a `client_commercial_snapshots`
 * row in the same transaction, under the client's row lock. Reads follow `clientScope`; writes are
 * Owner and Manager (route rule), an archived client is read-only.
 */
/** People per read of the staffing quote; a page of their deployments or payslips is capped well above what a month holds. */
const STAFFING_PEOPLE_PAGE = 200;
const STAFFING_ROWS_PAGE = 2000;

@Injectable()
export class ClientCommercialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly revisions: FeeRevisionsService,
    private readonly minimums: ClientBillingMinimumService,
  ) {}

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
    // The terms in force today: a revision that started on a later day is not on the row until a
    // write runs, so a read answers from the revisions and never writes (D-337).
    const due = await this.revisions.inForce(clientId, indiaDay(new Date()));
    return {
      ...(due && due.revisionId !== null ? due.terms : termsOf(row)),
      version: row.commercialSnapshots[0]?.version ?? 0,
    };
  }

  async set(
    caller: Caller,
    clientId: string,
    dto: SetClientCommercialDto,
  ): Promise<ClientCommercialResponse> {
    const next = normaliseTerms(dto);
    const problem = commercialTermsError(next);
    if (problem) throw new BadRequestException(problem);
    await this.editable(caller, clientId);
    // A revision whose day has come is put on the row before it is compared (D-336).
    await this.revisions.syncToday(clientId);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      // Scope was checked before the lock; the client may have moved to another manager since.
      await this.editable(caller, clientId, tx);
      const current = await tx.client.findUniqueOrThrow({
        where: { id: clientId },
        select: TERMS_SELECT,
      });
      if (sameTerms(termsOf(current), next)) return;
      await this.revisions.setNow(tx, clientId, next, caller);
      // The change leaves a before and after row per field (T-1914, D-1914).
      const after = await tx.client.findUniqueOrThrow({
        where: { id: clientId },
        select: TERMS_SELECT,
      });
      const rows = commercialEditRows(current, after, COMMERCIAL_TERM_FIELDS);
      if (rows.length > 0) {
        await tx.clientCommercialEdit.createMany({
          data: rows.map((row) => ({
            clientId,
            ...row,
            changedById: caller.id,
          })),
        });
      }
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
    // A recruitment agreement in force with fee terms prices the quote instead (T-1920, D-2020).
    const agreed = await agreementPricingFor(
      this.prisma,
      clientId,
      'RECRUITMENT',
      `${indiaDay(new Date()).slice(0, 7)}-01`,
    );
    const quote = quoteFee(agreed ? agreed.terms : terms, ctcPaise);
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
   * to the costs, which `payslipCount` shows. The month is priced on the terms in force on its first
   * day (its last day when the terms began mid-month), D-337. 400 when those are not a priceable staffing model.
   */
  async staffingQuote(
    caller: Caller,
    clientId: string,
    month: string,
  ): Promise<ClientStaffingQuoteResponse> {
    // Scope and any due revision first; then the terms the month is priced on, not today's (D-337).
    await this.get(caller, clientId);
    const monthFirst = `${month}-01`;
    const monthLast = monthEndOf(monthFirst);
    const priced = await this.revisions.partsOf(clientId, month);
    if (!priced) {
      throw new BadRequestException(
        'No fee terms were in force in that month.',
      );
    }
    const inForce = priced.first;
    const { terms } = inForce;
    if (!priced.parts.every((p) => isStaffingFeeModel(p.terms.model))) {
      throw new BadRequestException('Set a payroll staffing fee model first.');
    }
    if (priced.modelChanges) {
      throw new BadRequestException(MODEL_CHANGE_IN_MONTH);
    }
    // Each part's own calendar range, to count the person-days that fall in it (PER_HEAD prices those).
    const partRanges = priced.parts.map((p, i) => {
      const next = priced.parts[i + 1];
      return { from: p.from, to: next ? addDays(next.from, -1) : monthLast };
    });
    const partPersonDays = priced.parts.map(() => 0);
    const first = toDbDate(monthFirst);
    const last = toDbDate(monthLast);
    // Deployments of the month for the people at this client, so a person moved between clients is
    // split by days (T-997, D-1102); status comes from the log, not today's row. Read in pages of
    // people (rule 4), only the log up to the month's end, and summed as integers per person.
    const logEnd = new Date(`${addDays(monthLast, 1)}T00:00:00+05:30`);
    const overlaps = {
      startsOn: { lte: last },
      OR: [{ endsOn: null }, { endsOn: { gte: first } }],
    };
    const shares: PersonShare[] = [];
    let grossPaise = 0;
    let employerContributionsPaise = 0;
    const payslipUsers = new Set<string>();
    let cursor = '';
    for (;;) {
      const people = await this.prisma.employeeDeployment.findMany({
        where: { clientId, userId: { gt: cursor }, ...overlaps },
        select: { userId: true },
        distinct: ['userId'],
        orderBy: { userId: 'asc' },
        take: STAFFING_PEOPLE_PAGE,
      });
      if (people.length === 0) break;
      cursor = people[people.length - 1]?.userId ?? cursor;
      const userIds = people.map((p) => p.userId);
      const rows = await this.prisma.employeeDeployment.findMany({
        where: { userId: { in: userIds }, ...overlaps },
        select: {
          userId: true,
          clientId: true,
          startsOn: true,
          endsOn: true,
          status: true,
          updatedAt: true,
          changes: {
            where: { createdAt: { lt: logEnd } },
            select: { toStatus: true, createdAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: [{ userId: 'asc' }, { startsOn: 'asc' }, { id: 'asc' }],
        take: STAFFING_ROWS_PAGE,
      });
      const inputs = rows.map((r) => ({
        userId: r.userId,
        clientId: r.clientId,
        startsOn: fromDbDate(r.startsOn),
        endsOn: fromDbDate(r.endsOn),
        status: r.status,
        updatedOn: indiaDay(r.updatedAt),
        changes: r.changes.map((c) => ({
          on: indiaDay(c.createdAt),
          toStatus: c.toStatus,
        })),
      }));
      const pageShares = personShares(inputs, clientId, monthFirst, monthLast);
      if (priced.parts.length > 1) {
        for (const [i, range] of partRanges.entries()) {
          const inPart = personShares(inputs, clientId, range.from, range.to);
          partPersonDays[i] =
            (partPersonDays[i] ?? 0) + inPart.reduce((n, x) => n + x.days, 0);
        }
      }
      shares.push(...pageShares);
      // Monthly and weekly payslips both count; each lands on this client by its days, whole paise per payslip.
      const dayOf = new Map(pageShares.map((s) => [s.userId, s]));
      const payslips = await this.prisma.payslip.findMany({
        where: {
          userId: { in: [...dayOf.keys()] },
          month: first,
          archivedAt: null,
        },
        select: {
          userId: true,
          grossPaise: true,
          earningsPaise: true,
          unpaidLeavePaise: true,
          employerContributionsPaise: true,
        },
        orderBy: { id: 'asc' },
        take: STAFFING_ROWS_PAGE,
      });
      for (const p of payslips) {
        const s = dayOf.get(p.userId);
        if (!s) continue;
        payslipUsers.add(p.userId);
        grossPaise += Math.round(
          ((p.grossPaise + p.earningsPaise - p.unpaidLeavePaise) * s.days) /
            s.totalDays,
        );
        employerContributionsPaise += Math.round(
          (p.employerContributionsPaise * s.days) / s.totalDays,
        );
      }
    }
    const monthDays = daysBetween(monthFirst, monthLast) + 1;
    const personDays = shares.reduce((n, s) => n + s.days, 0);
    const headcountEquivalent =
      Math.round((personDays / monthDays) * 100) / 100;
    const costs = { grossPaise, employerContributionsPaise };
    const payslipCount = payslipUsers.size;
    const deployed = shares;
    // PER_HEAD prices the days: one head at the rate pro-rated, so a whole month is a whole head. A revision inside the
    // month prices each stretch on its own terms, and each on the person-days that fall in that stretch (T-1017, D-1141).
    const perHead = terms.model === 'PER_HEAD';
    const quote = staffingFeeParts(
      priced.parts.map((p, i) => ({
        ...p,
        terms:
          perHead && p.terms.feePaise !== null
            ? {
                ...p.terms,
                feePaise: Math.round(
                  (p.terms.feePaise *
                    (priced.parts.length > 1
                      ? (partPersonDays[i] ?? 0)
                      : personDays)) /
                    p.days,
                ),
              }
            : p.terms,
      })),
      monthDays,
      perHead ? 1 : deployed.length,
      costs,
    );
    if (!quote) {
      throw new BadRequestException('These terms cannot price this month.');
    }
    // The month's minimum billing applies to the whole client (D-372), so the quote adds it to the total.
    const { standing, effective } = await this.minimums.forMonth(
      clientId,
      month,
    );
    const applied = applyBillingMinimum(
      terms,
      effective,
      Math.round(headcountEquivalent),
      quote.feePaise,
    );
    if (!applied) {
      throw new BadRequestException('These terms cannot price this month.');
    }
    return {
      month,
      revisionId: inForce.revisionId,
      effectiveFrom: inForce.effectiveFrom,
      headcount: deployed.length,
      headcountEquivalent,
      payslipCount,
      ...costs,
      ...quote,
      commitmentHeads: applied.commitmentHeads,
      commitmentPaise: applied.commitmentPaise,
      minimumTopUpPaise: applied.topUpPaise,
      retainerPaise: applied.retainerPaise,
      minMonthlyPaise: applied.minMonthlyPaise,
      minHeadcount: applied.minHeadcount,
      minimumWarning: ignoredMinimumNote(terms.model, standing),
      totalPaise:
        quote.totalPaise + applied.commitmentPaise + applied.topUpPaise,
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
