import { Injectable, Logger } from '@nestjs/common';
import { INCENTIVE_LOOKBACK_MONTHS, type Role } from '@fa/shared';
import {
  fromDbDate,
  indiaDay,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import type { Prisma } from '../generated/prisma/client.js';
import { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import {
  expectedAmount,
  JOINING_FEE_SELECT,
  joiningFeeInput,
  REQUIREMENT_FEE_SELECT,
} from '../invoices/expected-invoice.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  incentiveDueOn,
  percentOfFeePaise,
  receivedFeePaise,
  slabAmountPaise,
  slabRatePaise,
} from './incentive-amount.js';
import { coveredByOriginal } from './incentive-sync.js';
import { paidLineWhere } from '../vendor-payouts/commission-engine.js';
import { receiptDueOn } from '../vendor-payouts/payout-release.js';
import type { EarningsBuckets } from '../vendor-payouts/payout-earnings.js';
import {
  addIncentive,
  invoicePaid,
  receiptsForecastPaise,
} from './incentive-earnings.js';

/** Joinings one rule reads in one sweep. A sweep that reaches it carries on at the next one (oldest first). */
const RAISE_BATCH = 2000;

/** Joinings `forecastOnReceipts` reads per batch. */
const FORECAST_BATCH = 500;

/** A person with the two links up the reporting line that decide who an incentive is for and which Manager covers them. */
const PERSON_CHAIN = {
  id: true,
  role: true,
  archivedAt: true,
  reportsToId: true,
  reportsTo: {
    select: { id: true, role: true, archivedAt: true, reportsToId: true },
  },
} satisfies Prisma.UserSelect;

const JOINING_SELECT = {
  id: true,
  joiningDate: true,
  // The fee a percent rule is a share of is the one the joining is invoiced at (T-2151): the same columns the raise reads.
  ...JOINING_FEE_SELECT,
  submission: {
    select: {
      owner: { select: PERSON_CHAIN },
      requirement: {
        select: {
          ...REQUIREMENT_FEE_SELECT,
          client: {
            select: {
              id: true,
              feePaise: true,
              billingDays: true,
              serviceType: true,
              sourcingFeePaise: true,
              sourcingFeeBasisPoints: true,
              feeCtcBasis: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.JoiningSelect;

type JoiningRow = Prisma.JoiningGetPayload<{ select: typeof JOINING_SELECT }>;

type Person = {
  id: string;
  role: Role;
  archivedAt: Date | null;
  reportsToId: string | null;
  reportsTo: { reportsToId: string | null } | null;
};

const RULE_SELECT = {
  id: true,
  name: true,
  roleScope: true,
  kind: true,
  amountPaise: true,
  basisPoints: true,
  onReceipts: true,
  clientId: true,
  agencyId: true,
  activeFrom: true,
  createdBy: { select: { id: true, role: true, archivedAt: true } },
  slabs: { select: { fromJoinings: true, amountPaise: true } },
} satisfies Prisma.IncentiveRuleSelect;

type RuleRow = Prisma.IncentiveRuleGetPayload<{ select: typeof RULE_SELECT }>;

/** The placement's live invoice line with what its invoice collected and its last receipt (T-2155). */
const RECEIPT_LINE = {
  where: { archivedAt: null, invoice: { status: 'ISSUED' } },
  select: {
    feePaise: true,
    invoice: {
      select: {
        totalPaise: true,
        settledPaise: true,
        offsetPaise: true,
        payments: {
          where: { archivedAt: null },
          orderBy: { receivedOn: 'desc' },
          select: { receivedOn: true },
          take: 1,
        },
      },
    },
  },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/** What a sweep did. */
export type RaiseResult = { raised: number; noFee: number };

/**
 * Who a joining earns for under a rule's `roleScope` (D-119): the submission's owner when they are
 * a Recruiter, or that Recruiter's Team Lead. A joining owned by a Team Lead or anyone else earns
 * nothing, and neither does an archived person.
 */
export function recipientOf(
  scope: RuleRow['roleScope'],
  owner: JoiningRow['submission']['owner'],
): Person | null {
  if (owner.role !== 'RECRUITER') return null;
  const person: Person | null =
    scope === 'RECRUITER'
      ? owner
      : owner.reportsTo?.role === 'TL'
        ? { ...owner.reportsTo, reportsTo: null }
        : null;
  return person && person.archivedAt === null ? person : null;
}

/**
 * Whether a rule's creator covers a person: the Owner everyone, a Manager the people who report to
 * them or to one of their reports (their `peopleScope`), nobody else, nobody if the creator has
 * been archived. A Manager's rule therefore never pays someone outside their chain.
 */
export function creatorCovers(
  creator: RuleRow['createdBy'],
  person: Person,
): boolean {
  if (creator.archivedAt !== null) return false;
  if (creator.role === 'BOSS') return true;
  if (creator.role !== 'MANAGER') return false;
  return (
    person.reportsToId === creator.id ||
    person.reportsTo?.reportsToId === creator.id
  );
}

/**
 * Raises incentives (T-783, D-119): for every live rule, one `PENDING` incentive per matured joining
 * (flat and percent rules) or per person and ended month (slab rules). It is idempotent: a partial
 * unique index per key (and `skipDuplicates`) means running it again, or twice at once, raises
 * nothing twice. A joining is matured when its joining date plus the client's billing days is not
 * after today; leaving Joined before that raises nothing. It runs as the system, over every
 * person, whoever asks; the caller's scope applies when they read the result.
 */
@Injectable()
export class IncentiveRaiseService {
  private readonly logger = new Logger(IncentiveRaiseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  async raise(now: Date = new Date()): Promise<RaiseResult> {
    const today = indiaDay(now);
    const rules = await this.prisma.incentiveRule.findMany({
      where: {
        archivedAt: null,
        active: true,
        activeFrom: { lte: toDbDate(today) },
      },
      select: RULE_SELECT,
      orderBy: { id: 'asc' },
    });
    const result: RaiseResult = { raised: 0, noFee: 0 };
    for (const rule of rules) {
      const one =
        rule.kind === 'SLAB'
          ? await this.raiseSlab(rule, today)
          : rule.onReceipts
            ? await this.raiseOnReceipts(rule, today)
            : await this.raisePerJoining(rule, today);
      result.raised += one.raised;
      result.noFee += one.noFee;
    }
    return result;
  }

  /**
   * Raises the receipts-basis incentives (D-22155b) a payment just earned (T-2222a, D-22222a): for each live receipts rule
   * of the agency, the joinings whose paid line is on one of `invoiceIds`, the way the sweep would raise them. Called by
   * the payment and receipt writes after their transaction commits, so a paid invoice has its incentive row without
   * anyone opening Incentives. The same partial unique index and `skipDuplicates` as the sweep mean a later sweep, a
   * second payment or two at once raise nothing twice. It never fails the payment: an error is logged and the next sweep
   * (an approver's incentives read or refresh) raises what this missed.
   */
  async raiseOnPayment(
    agencyId: string,
    invoiceIds: string[],
    now: Date = new Date(),
  ): Promise<RaiseResult> {
    const result: RaiseResult = { raised: 0, noFee: 0 };
    if (invoiceIds.length === 0) return result;
    const today = indiaDay(now);
    try {
      const rules = await this.prisma.incentiveRule.findMany({
        where: {
          agencyId,
          archivedAt: null,
          active: true,
          onReceipts: true,
          kind: 'PERCENT_OF_FEE',
          activeFrom: { lte: toDbDate(today) },
        },
        select: RULE_SELECT,
        orderBy: { id: 'asc' },
      });
      for (const rule of rules) {
        const one = await this.raiseOnReceipts(rule, today, invoiceIds);
        result.raised += one.raised;
        result.noFee += one.noFee;
      }
    } catch (error) {
      this.logger.warn(
        `Receipts incentives were not raised on payment; the next sweep raises them. ${String(error)}`,
      );
    }
    return result;
  }

  private async raisePerJoining(
    rule: RuleRow,
    today: string,
  ): Promise<RaiseResult> {
    const joinings = await this.prisma.joining.findMany({
      where: {
        AND: [
          JOINED_JOINING,
          { joiningDate: { gte: rule.activeFrom, lte: toDbDate(today) } },
          // A rule counts only the joinings of its own agency's clients (T-1500, D-780), also when it names no client.
          {
            submission: {
              requirement: { client: { agencyId: rule.agencyId } },
            },
          },
          ...(rule.clientId
            ? [{ submission: { requirement: { clientId: rule.clientId } } }]
            : []),
          {
            incentives: {
              none: { ruleId: rule.id, status: { not: 'LAPSED' } },
            },
          },
          // The replacement of a dropped placement whose incentive stands earns none (T-1747, FLOW-048).
          coveredByOriginal(rule.id),
        ],
      },
      select: JOINING_SELECT,
      orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
      take: RAISE_BATCH,
    });
    // The fee and terms in force today, not the column, which can lag a later-dated revision (D-337).
    const terms =
      rule.kind === 'PERCENT_OF_FEE'
        ? await this.revisions.applyInForce(
            joinings.map((j) => j.submission.requirement.client),
            today,
          )
        : null;
    let noFee = 0;
    const data: Prisma.IncentiveCreateManyInput[] = [];
    for (const joining of joinings) {
      const { owner, requirement } = joining.submission;
      const recipient = recipientOf(rule.roleScope, owner);
      if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
      const joiningDay = fromDbDate(joining.joiningDate);
      const dueOn = incentiveDueOn(joiningDay, requirement.client.billingDays);
      if (dueOn > today) continue;
      let amountPaise: number | null;
      let feePaise: number | null = null;
      if (rule.kind === 'PERCENT_OF_FEE') {
        // The fee the joining is invoiced at (`expectedAmount`, T-2151, D-2455): the commercial copied at Joined, so a
        // later JD fee edit waiting for approval never moves it, else the live approved JD, else the client's terms.
        feePaise = expectedAmount(
          joiningFeeInput(joining, terms?.get(requirement.client.id) ?? null),
        ).amountPaise;
        if (!feePaise || feePaise < 1 || rule.basisPoints === null) {
          noFee += 1;
          continue;
        }
        amountPaise = percentOfFeePaise(feePaise, rule.basisPoints);
      } else {
        amountPaise = rule.amountPaise;
      }
      if (amountPaise === null || amountPaise < 1) continue;
      data.push({
        ruleId: rule.id,
        recipientId: recipient.id,
        joiningId: joining.id,
        month: toDbDate(monthStartOf(joiningDay)),
        ruleName: rule.name,
        kind: rule.kind,
        basisPoints: rule.kind === 'PERCENT_OF_FEE' ? rule.basisPoints : null,
        ratePaise: rule.kind === 'PER_JOINING' ? rule.amountPaise : null,
        feePaise,
        amountPaise,
        dueOn: toDbDate(dueOn),
      });
    }
    return { raised: await this.insert(data), noFee };
  }

  /**
   * A percent rule paid on receipts (T-2155, D-22155b): one `PENDING` incentive per joining whose client invoice line is
   * on an invoice with nothing outstanding (`paidLineWhere`, the vendor payout's "client has paid"), for the share of the
   * line's fee the client paid in cash and TDS (`receivedFeePaise`: credit notes and write-offs are not money), due seven
   * days after the last receipt (FLOW-047). Partial receipts raise nothing yet; the maturity of the joining is not needed.
   * `invoiceIds` limits it to the lines of those invoices (`raiseOnPayment`).
   */
  private async raiseOnReceipts(
    rule: RuleRow,
    today: string,
    invoiceIds?: string[],
  ): Promise<RaiseResult> {
    const paidLine: Prisma.InvoiceLineWhereInput = {
      ...paidLineWhere(today, this.prisma.invoice.fields),
      ...(invoiceIds ? { invoiceId: { in: invoiceIds } } : {}),
    };
    const joinings = await this.prisma.joining.findMany({
      where: {
        AND: [
          JOINED_JOINING,
          { joiningDate: { gte: rule.activeFrom, lte: toDbDate(today) } },
          {
            submission: {
              requirement: { client: { agencyId: rule.agencyId } },
            },
          },
          ...(rule.clientId
            ? [{ submission: { requirement: { clientId: rule.clientId } } }]
            : []),
          {
            OR: [
              { invoiceLines: { some: paidLine } },
              { submission: { invoiceLines: { some: paidLine } } },
            ],
          },
          {
            incentives: {
              none: { ruleId: rule.id, status: { not: 'LAPSED' } },
            },
          },
          coveredByOriginal(rule.id),
        ],
      },
      select: {
        id: true,
        joiningDate: true,
        invoiceLines: RECEIPT_LINE,
        submission: {
          select: {
            owner: { select: PERSON_CHAIN },
            invoiceLines: RECEIPT_LINE,
          },
        },
      },
      orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
      take: RAISE_BATCH,
    });
    let noFee = 0;
    const data: Prisma.IncentiveCreateManyInput[] = [];
    for (const joining of joinings) {
      const recipient = recipientOf(rule.roleScope, joining.submission.owner);
      if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
      const line =
        joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
      if (!line || rule.basisPoints === null) continue;
      const feePaise = receivedFeePaise(line.feePaise, line.invoice);
      const amountPaise = percentOfFeePaise(feePaise, rule.basisPoints);
      if (feePaise < 1 || amountPaise < 1) {
        noFee += 1;
        continue;
      }
      const lastReceipt = line.invoice.payments[0];
      data.push({
        ruleId: rule.id,
        recipientId: recipient.id,
        joiningId: joining.id,
        month: toDbDate(monthStartOf(fromDbDate(joining.joiningDate))),
        ruleName: rule.name,
        kind: 'PERCENT_OF_FEE',
        basisPoints: rule.basisPoints,
        feePaise,
        amountPaise,
        dueOn: toDbDate(
          lastReceipt
            ? receiptDueOn(fromDbDate(lastReceipt.receivedOn))
            : today,
        ),
      });
    }
    return { raised: await this.insert(data), noFee };
  }

  /**
   * What the live receipts-basis rules will pay a person on joinings they have not raised yet (T-2222, D-22222), added to
   * their `buckets`: per rule, each Joined joining the rule's raise would pay this person (`recipientOf`, `creatorCovers`,
   * the same date, agency, client and replacement filters as `raiseOnReceipts`) with a live invoice line on an issued
   * invoice that really owed something after credits and write-offs. While the invoice is owed it is expected, at the
   * rule's share of the line's fee (`receiptsForecastPaise`). Once the client has paid in full it is what the sweep will
   * raise (the share of the fee received, due seven days after the last receipt) and counts as due or overdue, so the
   * money never drops out if the raise on payment (`raiseOnPayment`) missed it and the next sweep has not run yet. A
   * joining with a live incentive of the rule is left out, so a raised one counts only as that incentive. Joinings are
   * read in id batches.
   */
  async forecastOnReceipts(
    person: { id: string; agencyId: string },
    today: string,
    buckets: EarningsBuckets,
  ): Promise<void> {
    const rules = await this.prisma.incentiveRule.findMany({
      where: {
        agencyId: person.agencyId,
        archivedAt: null,
        active: true,
        onReceipts: true,
        kind: 'PERCENT_OF_FEE',
        activeFrom: { lte: toDbDate(today) },
      },
      select: RULE_SELECT,
      orderBy: { id: 'asc' },
    });
    // Paid or not: a paid invoice is raised only on the next sweep, so until then it is forecast too.
    const owingLine = {
      archivedAt: null,
      invoice: {
        status: 'ISSUED',
        offsetPaise: { lt: this.prisma.invoice.fields.totalPaise },
      },
    } satisfies Prisma.InvoiceLineWhereInput;
    for (const rule of rules) {
      if (rule.basisPoints === null) continue;
      let cursor: string | undefined;
      for (;;) {
        const joinings = await this.prisma.joining.findMany({
          where: {
            AND: [
              JOINED_JOINING,
              { joiningDate: { gte: rule.activeFrom, lte: toDbDate(today) } },
              {
                submission: {
                  requirement: { client: { agencyId: rule.agencyId } },
                  // Only joinings this person could earn on: their own, or (a TL rule) their Recruiters'.
                  owner: {
                    OR: [{ id: person.id }, { reportsToId: person.id }],
                  },
                },
              },
              ...(rule.clientId
                ? [{ submission: { requirement: { clientId: rule.clientId } } }]
                : []),
              {
                OR: [
                  { invoiceLines: { some: owingLine } },
                  { submission: { invoiceLines: { some: owingLine } } },
                ],
              },
              {
                incentives: {
                  none: { ruleId: rule.id, status: { not: 'LAPSED' } },
                },
              },
              coveredByOriginal(rule.id),
            ],
          },
          select: {
            id: true,
            invoiceLines: RECEIPT_LINE,
            submission: {
              select: {
                owner: { select: PERSON_CHAIN },
                invoiceLines: RECEIPT_LINE,
              },
            },
          },
          orderBy: { id: 'asc' },
          take: FORECAST_BATCH,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        for (const joining of joinings) {
          const recipient = recipientOf(
            rule.roleScope,
            joining.submission.owner,
          );
          if (recipient?.id !== person.id) continue;
          if (!creatorCovers(rule.createdBy, recipient)) continue;
          // The line the raise would read: the joining's own, else the selection's.
          const line =
            joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
          if (!line) continue;
          if (!invoicePaid(line.invoice)) {
            buckets.expectedPaise += receiptsForecastPaise(
              line.feePaise,
              line.invoice,
              rule.basisPoints,
            );
            continue;
          }
          // Paid in full: what `raiseOnReceipts` will raise, bucketed as that incentive will be.
          const lastReceipt = line.invoice.payments[0];
          addIncentive(
            buckets,
            {
              status: 'PENDING',
              heldAt: null,
              amountPaise: percentOfFeePaise(
                receivedFeePaise(line.feePaise, line.invoice),
                rule.basisPoints,
              ),
              dueOn: lastReceipt
                ? receiptDueOn(fromDbDate(lastReceipt.receivedOn))
                : today,
              clientPaid: true,
            },
            today,
          );
        }
        if (joinings.length < FORECAST_BATCH) break;
        cursor = joinings[joinings.length - 1]?.id;
      }
    }
  }

  private async raiseSlab(rule: RuleRow, today: string): Promise<RaiseResult> {
    const thisMonth = monthStartOf(today);
    const earliest = lookbackStart(thisMonth);
    const firstMonth = fromDbDate(rule.activeFrom);
    const from = firstMonth > earliest ? firstMonth : earliest;
    if (from >= thisMonth) return { raised: 0, noFee: 0 };
    const joinings = await this.prisma.joining.findMany({
      where: {
        AND: [
          JOINED_JOINING,
          { joiningDate: { gte: toDbDate(from), lt: toDbDate(thisMonth) } },
          {
            submission: {
              requirement: { client: { agencyId: rule.agencyId } },
            },
          },
          ...(rule.clientId
            ? [{ submission: { requirement: { clientId: rule.clientId } } }]
            : []),
        ],
      },
      select: JOINING_SELECT,
      orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
      take: RAISE_BATCH,
    });
    /** A person's joinings in a month; the month waits until every one of them has matured. */
    const groups = new Map<
      string,
      { recipient: Person; month: string; count: number; dueOn: string }
    >();
    for (const joining of joinings) {
      const { owner, requirement } = joining.submission;
      const recipient = recipientOf(rule.roleScope, owner);
      if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
      const joiningDay = fromDbDate(joining.joiningDate);
      const month = monthStartOf(joiningDay);
      const dueOn = incentiveDueOn(joiningDay, requirement.client.billingDays);
      const key = `${recipient.id}|${month}`;
      const group = groups.get(key);
      if (group) {
        group.count += 1;
        if (dueOn > group.dueOn) group.dueOn = dueOn;
      } else {
        groups.set(key, { recipient, month, count: 1, dueOn });
      }
    }
    const data: Prisma.IncentiveCreateManyInput[] = [];
    for (const group of groups.values()) {
      if (group.dueOn > today) continue;
      const ratePaise = slabRatePaise(rule.slabs, group.count);
      if (ratePaise === null) continue;
      const amountPaise = slabAmountPaise(ratePaise, group.count);
      if (amountPaise === null) {
        this.logger.warn(`Slab incentive of rule ${rule.id} is too large.`);
        continue;
      }
      data.push({
        ruleId: rule.id,
        recipientId: group.recipient.id,
        joiningId: null,
        month: toDbDate(group.month),
        ruleName: rule.name,
        kind: 'SLAB',
        ratePaise,
        joiningCount: group.count,
        amountPaise,
        dueOn: toDbDate(group.dueOn),
      });
    }
    return { raised: await this.insert(data), noFee: 0 };
  }

  /** Writes new rows and their RAISED events together; a row that already exists is skipped and gets no event. */
  private async insert(
    data: Prisma.IncentiveCreateManyInput[],
  ): Promise<number> {
    if (data.length === 0) return 0;
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.incentive.createManyAndReturn({
        data,
        skipDuplicates: true,
        select: { id: true },
      });
      if (rows.length > 0) {
        await tx.incentiveEvent.createMany({
          data: rows.map((row) => ({
            incentiveId: row.id,
            kind: 'RAISED' as const,
            fromStatus: null,
            toStatus: 'PENDING' as const,
            byId: null,
          })),
        });
      }
      return rows.length;
    });
  }
}

/** The first day of the month `INCENTIVE_LOOKBACK_MONTHS` before `thisMonth` (`YYYY-MM-01`). */
function lookbackStart(thisMonth: string): string {
  const date = toDbDate(thisMonth);
  date.setUTCMonth(date.getUTCMonth() - INCENTIVE_LOOKBACK_MONTHS);
  return fromDbDate(date);
}
