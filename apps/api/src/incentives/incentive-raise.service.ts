import { Injectable, Logger } from '@nestjs/common';
import {
  INCENTIVE_LOOKBACK_MONTHS,
  type PayoutTermValues,
  type Role,
} from '@fa/shared';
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
import {
  isReceiptTerm,
  loadRecruiterTerms,
  slabJoiningsWhere,
  termJoiningPrice,
  termKey,
  termReceiptPaise,
} from './incentive-term.js';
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

/** A job with a Recruiter term of these kinds is priced per joining by the term; the percent kind only on receipts (T-2307). */
const PER_JOINING_TERM = {
  payoutTerms: {
    some: {
      kind: { in: ['FLAT_PER_JOINING', 'CLOSURE_SLAB'] },
      userId: { not: null },
    },
  },
} satisfies Prisma.RequirementWhereInput;
const RECEIPT_TERM = {
  payoutTerms: {
    some: { kind: 'PERCENT_OF_REVENUE', userId: { not: null } },
  },
} satisfies Prisma.RequirementWhereInput;

/** The ids the terms of a batch are read for: each joining's job and its owner and the owner's Team Lead. */
function termPairs(
  joinings: {
    submission: {
      requirementId: string;
      owner: { id: string; reportsTo: { id: string } | null };
    };
  }[],
): { requirementId: string; userIds: string[] }[] {
  return joinings.map(({ submission }) => ({
    requirementId: submission.requirementId,
    userIds: [
      submission.owner.id,
      ...(submission.owner.reportsTo ? [submission.owner.reportsTo.id] : []),
    ],
  }));
}

const JOINING_SELECT = {
  id: true,
  joiningDate: true,
  // The fee a percent rule is a share of is the one the joining is invoiced at (T-2151): the same columns the raise reads.
  ...JOINING_FEE_SELECT,
  submission: {
    select: {
      requirementId: true,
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
              sourcingFeeCtcBasis: true,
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
      for (const one of await this.raiseRule(rule, today)) {
        result.raised += one.raised;
        result.noFee += one.noFee;
      }
    }
    return result;
  }

  /**
   * The raises one rule makes (T-2307, D-22307): the rule's own pay, and a Recruiter's job term in its place. A term of
   * the flat or slab kind prices the joining per joining (a receipts rule has a per-joining pass for these too), a percent
   * of revenue term only on the client money received (a receipts rule's own pass reads the term, every other rule
   * gets a receipts pass that takes only joinings with such a term).
   */
  private async raiseRule(rule: RuleRow, today: string, invoiceIds?: string[]) {
    if (invoiceIds) {
      return [
        await this.raiseOnReceipts(
          rule,
          today,
          invoiceIds,
          !this.onReceipts(rule),
        ),
      ];
    }
    if (rule.kind === 'SLAB') {
      return [
        await this.raiseSlab(rule, today),
        await this.raiseOnReceipts(rule, today, undefined, true),
      ];
    }
    if (this.onReceipts(rule)) {
      return [
        await this.raiseOnReceipts(rule, today, undefined, false),
        await this.raisePerJoining(rule, today, true),
      ];
    }
    return [
      await this.raisePerJoining(rule, today, false),
      await this.raiseOnReceipts(rule, today, undefined, true),
    ];
  }

  /**
   * The (joining, person) pairs that already hold a live incentive from any rule. A term prices a joining once for its
   * Recruiter whichever rules cover them, so a second rule never raises the term again (T-2307).
   */
  private async paidPairs(joiningIds: string[]): Promise<Set<string>> {
    if (joiningIds.length === 0) return new Set();
    const rows = await this.prisma.incentive.findMany({
      where: { joiningId: { in: joiningIds }, status: { not: 'LAPSED' } },
      select: { joiningId: true, recipientId: true },
    });
    return new Set(rows.map((r) => `${r.joiningId}|${r.recipientId}`));
  }

  /** A percent rule paid on receipts. */
  private onReceipts(rule: RuleRow): boolean {
    return rule.onReceipts && rule.kind === 'PERCENT_OF_FEE';
  }

  /**
   * One joining's per-joining price under a flat or slab term; the closure slab counts the person's joinings on the job
   * in the joining's month (`cache` keeps one count per person, job and month).
   */
  private async termPrice(
    term: PayoutTermValues,
    requirementId: string,
    personId: string,
    joiningDay: string,
    cache: Map<string, number>,
  ) {
    let count = 1;
    if (term.kind === 'CLOSURE_SLAB') {
      const key = `${requirementId}|${personId}|${monthStartOf(joiningDay)}`;
      let counted = cache.get(key);
      if (counted === undefined) {
        counted = await this.prisma.joining.count({
          where: slabJoiningsWhere(requirementId, personId, joiningDay),
        });
        cache.set(key, counted);
      }
      count = counted;
    }
    return termJoiningPrice(term, count);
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
          activeFrom: { lte: toDbDate(today) },
        },
        select: RULE_SELECT,
        orderBy: { id: 'asc' },
      });
      for (const rule of rules) {
        for (const one of await this.raiseRule(rule, today, invoiceIds)) {
          result.raised += one.raised;
          result.noFee += one.noFee;
        }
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
    termOnly: boolean,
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
          ...(termOnly
            ? [{ submission: { requirement: PER_JOINING_TERM } }]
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
      rule.kind === 'PERCENT_OF_FEE' && !termOnly
        ? await this.revisions.applyInForce(
            joinings.map((j) => j.submission.requirement.client),
            today,
          )
        : null;
    const recruiterTerms = await loadRecruiterTerms(
      this.prisma,
      termPairs(joinings),
    );
    const slabCounts = new Map<string, number>();
    const paid = await this.paidPairs(joinings.map((j) => j.id));
    let noFee = 0;
    const data: Prisma.IncentiveCreateManyInput[] = [];
    for (const joining of joinings) {
      const { owner, requirement } = joining.submission;
      const recipient = recipientOf(rule.roleScope, owner);
      if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
      const joiningDay = fromDbDate(joining.joiningDate);
      const dueOn = incentiveDueOn(joiningDay, requirement.client.billingDays);
      if (dueOn > today) continue;
      const term = recruiterTerms.get(
        termKey(joining.submission.requirementId, recipient.id),
      );
      if (term) {
        // The job's term for this person replaces the rule's pay (T-2307); a percent term is raised on receipts only.
        if (isReceiptTerm(term)) continue;
        if (paid.has(`${joining.id}|${recipient.id}`)) continue;
        const price = await this.termPrice(
          term,
          joining.submission.requirementId,
          recipient.id,
          joiningDay,
          slabCounts,
        );
        if (!price) continue;
        data.push({
          ruleId: rule.id,
          recipientId: recipient.id,
          joiningId: joining.id,
          month: toDbDate(monthStartOf(joiningDay)),
          ruleName: rule.name,
          kind: 'PER_JOINING',
          basisPoints: null,
          ratePaise: price.ratePaise,
          feePaise: null,
          amountPaise: price.amountPaise,
          dueOn: toDbDate(dueOn),
        });
        continue;
      }
      if (termOnly) continue;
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
    invoiceIds: string[] | undefined,
    termOnly: boolean,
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
          ...(termOnly ? [{ submission: { requirement: RECEIPT_TERM } }] : []),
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
            requirementId: true,
            owner: { select: PERSON_CHAIN },
            invoiceLines: RECEIPT_LINE,
          },
        },
      },
      orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
      take: RAISE_BATCH,
    });
    const recruiterTerms = await loadRecruiterTerms(
      this.prisma,
      termPairs(joinings),
    );
    const paid = await this.paidPairs(joinings.map((j) => j.id));
    let noFee = 0;
    const data: Prisma.IncentiveCreateManyInput[] = [];
    for (const joining of joinings) {
      const recipient = recipientOf(rule.roleScope, joining.submission.owner);
      if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
      const term = recruiterTerms.get(
        termKey(joining.submission.requirementId, recipient.id),
      );
      // One term row per joining and person, whichever rule raised it first (T-2307).
      if (term && paid.has(`${joining.id}|${recipient.id}`)) continue;
      // A flat or slab term is a per-joining price (`raisePerJoining`); a joining with none and a pass for terms only is not ours.
      if (term ? !isReceiptTerm(term) : termOnly) continue;
      const line =
        joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
      const basisPoints = term ? term.basisPoints : rule.basisPoints;
      if (!line || basisPoints === null) continue;
      const feePaise = receivedFeePaise(line.feePaise, line.invoice);
      const amountPaise = term
        ? termReceiptPaise(term, feePaise)
        : percentOfFeePaise(feePaise, basisPoints);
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
        basisPoints,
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
      // A receipts rule pays on receipts itself; any other rule only where the job holds a percent-of-revenue term (T-2307).
      const termOnly = !this.onReceipts(rule);
      if (!termOnly && rule.basisPoints === null) continue;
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
              ...(termOnly
                ? [{ submission: { requirement: RECEIPT_TERM } }]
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
                requirementId: true,
                owner: { select: PERSON_CHAIN },
                invoiceLines: RECEIPT_LINE,
              },
            },
          },
          orderBy: { id: 'asc' },
          take: FORECAST_BATCH,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        const recruiterTerms = await loadRecruiterTerms(
          this.prisma,
          termPairs(joinings),
        );
        for (const joining of joinings) {
          const recipient = recipientOf(
            rule.roleScope,
            joining.submission.owner,
          );
          if (recipient?.id !== person.id) continue;
          if (!creatorCovers(rule.createdBy, recipient)) continue;
          const term = recruiterTerms.get(
            termKey(joining.submission.requirementId, recipient.id),
          );
          // The same split as the raise: a percent term pays on receipts, a flat or slab term per joining, no term the rule.
          if (term ? !isReceiptTerm(term) : termOnly) continue;
          const basisPoints = term ? term.basisPoints : rule.basisPoints;
          if (basisPoints === null) continue;
          // The line the raise would read: the joining's own, else the selection's.
          const line =
            joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
          if (!line) continue;
          if (!invoicePaid(line.invoice)) {
            buckets.expectedPaise += receiptsForecastPaise(
              line.feePaise,
              line.invoice,
              basisPoints,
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
              amountPaise: term
                ? termReceiptPaise(
                    term,
                    receivedFeePaise(line.feePaise, line.invoice),
                  )
                : percentOfFeePaise(
                    receivedFeePaise(line.feePaise, line.invoice),
                    basisPoints,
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
    const recruiterTerms = await loadRecruiterTerms(
      this.prisma,
      termPairs(joinings),
    );
    const slabCounts = new Map<string, number>();
    const termRows: Prisma.IncentiveCreateManyInput[] = [];
    const paid = await this.paidPairs(joinings.map((j) => j.id));
    for (const joining of joinings) {
      const { owner, requirement } = joining.submission;
      const recipient = recipientOf(rule.roleScope, owner);
      if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
      const joiningDay = fromDbDate(joining.joiningDate);
      const month = monthStartOf(joiningDay);
      const dueOn = incentiveDueOn(joiningDay, requirement.client.billingDays);
      const term = recruiterTerms.get(
        termKey(joining.submission.requirementId, recipient.id),
      );
      if (term) {
        // The job's term replaces the slab for this person (T-2307): not counted in the month's slab, priced by the term
        // per joining once the month has ended and its joinings matured; a percent term is raised on receipts.
        if (isReceiptTerm(term) || dueOn > today) continue;
        if (paid.has(`${joining.id}|${recipient.id}`)) continue;
        const price = await this.termPrice(
          term,
          joining.submission.requirementId,
          recipient.id,
          joiningDay,
          slabCounts,
        );
        if (!price) continue;
        termRows.push({
          ruleId: rule.id,
          recipientId: recipient.id,
          joiningId: joining.id,
          month: toDbDate(month),
          ruleName: rule.name,
          kind: 'PER_JOINING',
          basisPoints: null,
          ratePaise: price.ratePaise,
          feePaise: null,
          amountPaise: price.amountPaise,
          dueOn: toDbDate(dueOn),
        });
        continue;
      }
      const key = `${recipient.id}|${month}`;
      const group = groups.get(key);
      if (group) {
        group.count += 1;
        if (dueOn > group.dueOn) group.dueOn = dueOn;
      } else {
        groups.set(key, { recipient, month, count: 1, dueOn });
      }
    }
    const data: Prisma.IncentiveCreateManyInput[] = [...termRows];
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
