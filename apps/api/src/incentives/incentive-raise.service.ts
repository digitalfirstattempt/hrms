import { Injectable, Logger } from '@nestjs/common';
import {
  INCENTIVE_LOOKBACK_MONTHS,
  isRecruiter,
  isTeamLead,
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
  receiptsReleaseSchedule,
  unraisedReceiptShares,
  type HeldReceiptRow,
  type ReceiptShare,
  slabAmountPaise,
  slabRatePaise,
  slabTopUp,
  type HeldSlabRow,
} from './incentive-amount.js';
import { commercialFor } from '../invoices/rate-snapshot.js';
import {
  coveredByOriginal,
  coveredByOriginalTerm,
  DROPPED_PAYABLE_JOINING,
  raisedDropAmountPaise,
} from './incentive-sync.js';
import {
  isReceiptTerm,
  loadRecruiterTerms,
  slabJoiningsWhere,
  TERM_RULE_NAME,
  termHolders,
  termJoiningPrice,
  termKey,
  termReceiptPaise,
} from './incentive-term.js';
import type { InvoiceReceipt } from '../vendor-payouts/payout-release.js';
import type { EarningsBuckets } from '../vendor-payouts/payout-earnings.js';
import { addIncentive, receiptsForecastPaise } from './incentive-earnings.js';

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
  // A dropped joining is priced by its client's drop payout rule (T-2367a).
  droppedOn: true,
  // The fee a percent rule is a share of is the one the joining is invoiced at (T-2151): the same columns the raise reads.
  ...JOINING_FEE_SELECT,
  submission: {
    select: {
      requirementId: true,
      stage: true,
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
              dropPayoutRule: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.JoiningSelect;

type JoiningRow = Prisma.JoiningGetPayload<{ select: typeof JOINING_SELECT }>;

/**
 * The placement's live invoice line (not archived, on an issued invoice: a void one does not count) with the fee it was
 * invoiced at (D-22465): a percent rule is a share of that fee once the joining is invoiced.
 */
const INVOICED_FEE_LINE = {
  where: { archivedAt: null, invoice: { status: 'ISSUED' } },
  select: { feePaise: true },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/** `JOINING_SELECT` plus the live invoice line on the joining or on its selection, for a percent rule. */
const PER_JOINING_SELECT = {
  ...JOINING_SELECT,
  invoiceLines: INVOICED_FEE_LINE,
  submission: {
    select: {
      ...JOINING_SELECT.submission.select,
      invoiceLines: INVOICED_FEE_LINE,
    },
  },
} satisfies Prisma.JoiningSelect;

/** The note on the RAISED event of a slab top-up row (D-22464). */
export const SLAB_TOP_UP_NOTE =
  'Slab top-up: the month reached a higher count.';

/** A live row of a slab month or a term joining, as `slabTopUp` and the term pass read it. */
const HELD_SLAB_SELECT = {
  ruleId: true,
  recipientId: true,
  joiningId: true,
  month: true,
  receiptOn: true,
  status: true,
  amountPaise: true,
  amountBeforeDropPaise: true,
  heldAt: true,
  topUpSeq: true,
} satisfies Prisma.IncentiveSelect;

type HeldRow = Prisma.IncentiveGetPayload<{ select: typeof HELD_SLAB_SELECT }>;

/** The joinings a per-joining rule or term raises for: Joined, or dropped inside the period under a paying rule (T-2367a). */
const PER_JOINING_RAISABLE: Prisma.JoiningWhereInput = {
  OR: [JOINED_JOINING, DROPPED_PAYABLE_JOINING],
};

/** The columns of a new incentive row the client's drop payout rule decides (T-2367a). */
type DropRaise = Pick<
  Prisma.IncentiveCreateManyInput,
  'amountPaise' | 'amountBeforeDropPaise'
>;

/**
 * What a per-joining raise writes for a joining (T-2367a, D-22367, D-22367a): a Joined one its full amount. A joining
 * dropped inside the replacement period (`DROPPED_PAYABLE_JOINING`, its case open or cancelled, T-2367aaa) before its
 * incentive was raised gets what the client's
 * drop payout rule keeps (`raisedDropAmountPaise`, the one pro-rata formula), over the replacement days the case was
 * opened on (`commercialFor`, as `openReplacementCase`): Pro rata the share served, the full amount kept in
 * `amountBeforeDropPaise` so a replacement joining or a return to Joined restores it (`releaseIncentiveHold`); Full the
 * whole with no hold, payable at once like a row raised before the drop (`applyDropIncentiveRule` lifts that one's hold;
 * T-2367aa, D-22367a). Null raises nothing: Zero, unknown replacement days, or a cut below 1 paise.
 */
export function dropRaise(
  joining: Pick<
    JoiningRow,
    | 'joiningDate'
    | 'droppedOn'
    | 'rateSnapshotAt'
    | 'rateFeePaise'
    | 'rateFeePercentBp'
    | 'rateReplacementDays'
  > & {
    submission: {
      stage: JoiningRow['submission']['stage'];
      requirement: Pick<
        JoiningRow['submission']['requirement'],
        'approvalStatus' | 'feePaise' | 'feePercentBp' | 'replacementDays'
      > & {
        client: Pick<
          JoiningRow['submission']['requirement']['client'],
          'dropPayoutRule'
        >;
      };
    };
  },
  amountPaise: number,
): DropRaise | null {
  const { droppedOn, submission } = joining;
  if (submission.stage !== 'DROPPED' || !droppedOn) return { amountPaise };
  const rule = submission.requirement.client.dropPayoutRule;
  const { replacementDays, jdApproved } = commercialFor(joining, {
    approvalStatus: submission.requirement.approvalStatus,
    feePaise: submission.requirement.feePaise,
    feePercentBp: submission.requirement.feePercentBp,
    replacementDays: submission.requirement.replacementDays,
  });
  if (!jdApproved || replacementDays === null) return null;
  const kept = raisedDropAmountPaise(
    rule,
    amountPaise,
    fromDbDate(joining.joiningDate),
    fromDbDate(droppedOn),
    replacementDays,
  );
  if (kept < 1) return null;
  return kept === amountPaise
    ? { amountPaise }
    : { amountPaise: kept, amountBeforeDropPaise: amountPaise };
}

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

/** The placement's live invoice line with what its invoice collected and every live receipt on it (T-2155, T-2333). */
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
          orderBy: { receivedOn: 'asc' },
          select: { receivedOn: true, amountPaise: true, tdsPaise: true },
        },
      },
    },
  },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/**
 * An invoice line of an issued invoice that has money received on it and something really owed after credits and
 * write-offs (T-2333, FLOW-046): a receipts incentive releases on each receipt, not only when the invoice is paid in full.
 */
function receivedLineWhere(
  fields: Prisma.InvoiceFieldRefs,
  invoiceIds?: string[],
): Prisma.InvoiceLineWhereInput {
  return {
    archivedAt: null,
    ...(invoiceIds ? { invoiceId: { in: invoiceIds } } : {}),
    invoice: {
      status: 'ISSUED',
      offsetPaise: { lt: fields.totalPaise },
      payments: { some: { archivedAt: null } },
    },
  };
}

/** The line's live receipts as the release schedule reads them: cash and TDS per receipt. */
function receiptsOf(line: {
  invoice: {
    payments: { receivedOn: Date; amountPaise: number; tdsPaise: number }[];
  };
}): InvoiceReceipt[] {
  return line.invoice.payments.map((p) => ({
    receivedOn: fromDbDate(p.receivedOn) as string,
    paise: p.amountPaise + p.tdsPaise,
  }));
}

/** What a person already holds on a joining: a whole-joining row (no receipt day) or the receipt rows raised. */
type HeldReceipts = { whole: boolean; rows: HeldReceiptRow[] };
type RaisedReceipts = Map<string, HeldReceipts>;

/** What a sweep did. */
export type RaiseResult = { raised: number; noFee: number };

/**
 * Limits a sweep (T-2497, D-22497): with `recipient` set only that person's rows are written, so a Team Lead's or
 * Recruiter's own read raises their own matured incentives and nobody else's. The person's role says which joinings
 * can pay them, so the limited sweep reads only those (`recipientJoinings`) and only the rules that can name them.
 */
export type RaiseOptions = { recipient?: { id: string; role: Role } };

/** Whether a sweep limited by `options` leaves this person's row out. */
function leftOut(options: RaiseOptions, personId: string): boolean {
  return options.recipient !== undefined && options.recipient.id !== personId;
}

/**
 * The rule scope that can name a person of `role` (D-119, `recipientOf`): a Recruiter-scope rule pays Recruiters, a
 * TL-scope rule Team Leads. Nobody else is ever a recipient, of a rule or a job term (`termHolders`).
 */
function scopeOfRole(role: Role): RuleRow['roleScope'] | null {
  if (isRecruiter(role)) return 'RECRUITER';
  if (isTeamLead(role)) return 'TL';
  return null;
}

/**
 * The joinings a sweep limited to one recipient can pay them on (T-2497): a Recruiter's own submissions, a Team Lead's
 * Recruiters' (the owner and the owner's Team Lead are the only people `recipientOf` and `termHolders` name). Empty for
 * an unlimited sweep. The in-memory `leftOut` check stays as the guard on what is written.
 */
function recipientJoinings(options: RaiseOptions): Prisma.JoiningWhereInput[] {
  const { recipient } = options;
  if (!recipient) return [];
  return isTeamLead(recipient.role)
    ? [{ submission: { owner: { reportsToId: recipient.id } } }]
    : [{ submission: { ownerId: recipient.id } }];
}

/** A job-term filter narrowed, in a limited sweep, to the terms the recipient holds themselves (T-2497). */
function termHeldBy(
  term: typeof PER_JOINING_TERM | typeof RECEIPT_TERM,
  options: RaiseOptions,
): Prisma.RequirementWhereInput {
  const { recipient } = options;
  if (!recipient) return term;
  return {
    payoutTerms: { some: { ...term.payoutTerms.some, userId: recipient.id } },
  };
}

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
 * person of the agency, whoever asks, unless `RaiseOptions.recipient` limits it to one person's
 * rows (a Team Lead's or Recruiter's own read, T-2497, D-22497); the caller's scope applies when
 * they read the result.
 */
@Injectable()
export class IncentiveRaiseService {
  private readonly logger = new Logger(IncentiveRaiseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  /**
   * Raises what has matured for one agency's rules and terms: never another agency's. `options.recipient` reads and
   * writes only that person's rows (T-2497, D-22497).
   */
  async raise(
    agencyId: string,
    now: Date = new Date(),
    options: RaiseOptions = {},
  ): Promise<RaiseResult> {
    const result: RaiseResult = { raised: 0, noFee: 0 };
    // Only a Recruiter or a Team Lead is ever paid: a sweep limited to anyone else has nothing to read.
    if (options.recipient && !scopeOfRole(options.recipient.role)) {
      return result;
    }
    const today = indiaDay(now);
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
      for (const one of await this.raiseRule(rule, today, undefined, options)) {
        result.raised += one.raised;
        result.noFee += one.noFee;
      }
    }
    for (const one of await this.raiseTerms(
      today,
      agencyId,
      undefined,
      options,
    )) {
      result.raised += one.raised;
      result.noFee += one.noFee;
    }
    return result;
  }

  /**
   * The raises one rule makes. A joining whose Recruiter (or Team Lead) holds a job term is left to the term sweep
   * (`raiseTerms`, T-2317, D-22317): a rule never prices it, so a term is priced once however many rules match.
   */
  private async raiseRule(
    rule: RuleRow,
    today: string,
    invoiceIds?: string[],
    options: RaiseOptions = {},
  ) {
    if (invoiceIds) {
      // A payment only matters to a receipts rule; the term sweep reads the same invoices separately.
      return this.onReceipts(rule)
        ? [await this.raiseOnReceipts(rule, today, invoiceIds)]
        : [];
    }
    // A limited sweep skips, unread, a rule that can never name its recipient (T-2497).
    if (
      options.recipient &&
      rule.roleScope !== scopeOfRole(options.recipient.role)
    ) {
      return [];
    }
    if (rule.kind === 'SLAB') {
      return [await this.raiseSlab(rule, today, options)];
    }
    if (this.onReceipts(rule)) {
      return [await this.raiseOnReceipts(rule, today, undefined, options)];
    }
    return [await this.raisePerJoining(rule, today, options)];
  }

  /**
   * The live incentives of the joinings from any rule or term, by `joiningId|recipientId`, so the term sweep never
   * writes a second first row for a person (T-2307, T-2317) and tops up a closure-slab term's rows (D-22464).
   */
  private async paidPairs(
    joiningIds: string[],
  ): Promise<Map<string, HeldRow[]>> {
    const held = new Map<string, HeldRow[]>();
    if (joiningIds.length === 0) return held;
    const rows = await this.prisma.incentive.findMany({
      where: { joiningId: { in: joiningIds }, status: { not: 'LAPSED' } },
      select: HELD_SLAB_SELECT,
    });
    for (const row of rows) {
      const key = `${row.joiningId}|${row.recipientId}`;
      held.set(key, [...(held.get(key) ?? []), row]);
    }
    return held;
  }

  /**
   * What the joinings already hold, by `joiningId|recipientId` (T-2333): a row with no receipt day covers the whole
   * joining (a flat row, or a receipts row from before the per-receipt release), a row with one is a receipt row with
   * what it pays (the amount before a drop cut, so a cut is never raised again). `ruleId` limits it to one rule's rows (a rule's sweep); none reads every live row (the term sweep).
   */
  private async raisedReceipts(
    joiningIds: string[],
    ruleId?: string,
  ): Promise<RaisedReceipts> {
    const held: RaisedReceipts = new Map();
    if (joiningIds.length === 0) return held;
    const rows = await this.prisma.incentive.findMany({
      where: {
        joiningId: { in: joiningIds },
        status: { not: 'LAPSED' },
        ...(ruleId ? { ruleId } : {}),
      },
      select: {
        joiningId: true,
        recipientId: true,
        receiptOn: true,
        amountPaise: true,
        amountBeforeDropPaise: true,
        feePaise: true,
      },
    });
    for (const row of rows) {
      const key = `${row.joiningId}|${row.recipientId}`;
      const entry = held.get(key) ?? { whole: false, rows: [] };
      if (row.receiptOn) {
        entry.rows.push({
          receiptOn: fromDbDate(row.receiptOn) as string,
          amountPaise: row.amountBeforeDropPaise ?? row.amountPaise,
          feePaise: row.feePaise ?? 0,
        });
      } else entry.whole = true;
      held.set(key, entry);
    }
    return held;
  }

  /**
   * Adds what the receipts sweep will raise and has not yet (`unraisedReceiptShares`, the raise's own rows) as due, or
   * overdue past `receipt + 7` (T-2333).
   */
  private addUnraised(
    buckets: EarningsBuckets,
    parts: ReceiptShare[],
    mine: HeldReceipts | undefined,
    today: string,
  ): void {
    if (mine?.whole) return;
    for (const part of unraisedReceiptShares(parts, mine?.rows ?? [])) {
      if (part.feePaise < 1 || part.amountPaise < 1) continue;
      addIncentive(
        buckets,
        {
          status: 'PENDING',
          heldAt: null,
          amountPaise: part.amountPaise,
          dueOn: part.dueOn,
          clientPaid: true,
        },
        today,
      );
    }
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
      for (const one of await this.raiseTerms(today, agencyId, invoiceIds)) {
        result.raised += one.raised;
        result.noFee += one.noFee;
      }
    } catch (error) {
      this.logger.warn(
        `Receipts incentives were not raised on payment; the next sweep raises them. ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
    return result;
  }

  private async raisePerJoining(
    rule: RuleRow,
    today: string,
    options: RaiseOptions,
  ): Promise<RaiseResult> {
    let raised = 0;
    let noFee = 0;
    let cursor: string | undefined;
    // Page on, so joinings a term covers (skipped, never given a row here) cannot starve newer ones (T-2317).
    for (;;) {
      const joinings = await this.prisma.joining.findMany({
        where: {
          AND: [
            // Joined, or dropped inside the replacement period under a Pro rata or Full client rule (T-2367a).
            PER_JOINING_RAISABLE,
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
            // A limited sweep reads only the joinings that can pay its recipient (T-2497).
            ...recipientJoinings(options),
            {
              incentives: {
                none: { ruleId: rule.id, status: { not: 'LAPSED' } },
              },
            },
            // The replacement of a dropped placement whose incentive stands earns none (T-1747, FLOW-048).
            coveredByOriginal(rule.id),
          ],
        },
        select: PER_JOINING_SELECT,
        orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
        take: RAISE_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      // A joining not invoiced yet is priced on the fee and terms in force today, not the column, which can lag a
      // later-dated revision (D-337); an invoiced one on its invoice line (D-22465), so it needs no lookup.
      const terms =
        rule.kind === 'PERCENT_OF_FEE'
          ? await this.revisions.applyInForce(
              joinings
                .filter((j) => !invoicedLine(j))
                .map((j) => j.submission.requirement.client),
              today,
            )
          : null;
      const recruiterTerms = await loadRecruiterTerms(
        this.prisma,
        termPairs(joinings),
      );
      const data: Prisma.IncentiveCreateManyInput[] = [];
      for (const joining of joinings) {
        const { owner, requirement } = joining.submission;
        const recipient = recipientOf(rule.roleScope, owner);
        if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
        if (leftOut(options, recipient.id)) continue;
        const joiningDay = fromDbDate(joining.joiningDate);
        const dueOn = incentiveDueOn(
          joiningDay,
          requirement.client.billingDays,
        );
        if (dueOn > today) continue;
        // The job's term for this person prices the joining, as its own row (`raiseTerms`, T-2317).
        if (
          recruiterTerms.has(
            termKey(joining.submission.requirementId, recipient.id),
          )
        ) {
          continue;
        }
        let amountPaise: number | null;
        let feePaise: number | null = null;
        if (rule.kind === 'PERCENT_OF_FEE') {
          // The fee on the joining's live invoice line (D-22465). Not invoiced yet (or its invoice voided): the
          // fee it will be invoiced at (`expectedAmount`, T-2151, D-2455): the commercial copied at Joined, so a later JD
          // fee edit waiting for approval never moves it, else the live approved JD, else the client's terms.
          feePaise =
            invoicedLine(joining)?.feePaise ??
            expectedAmount(
              joiningFeeInput(
                joining,
                terms?.get(requirement.client.id) ?? null,
              ),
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
        // A dropped joining gets what its client's drop payout rule keeps (T-2367a).
        const kept = dropRaise(joining, amountPaise);
        if (!kept) continue;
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
          dueOn: toDbDate(dueOn),
          ...kept,
        });
      }
      raised += await this.insert(data);
      if (joinings.length < RAISE_BATCH) break;
      cursor = joinings[joinings.length - 1]?.id;
    }
    return { raised, noFee };
  }

  /**
   * A percent rule paid on receipts (T-2155, D-22155b; per receipt T-2333, D-22333, FLOW-046/047): one `PENDING`
   * incentive per client receipt day on the joining's invoice line, for the share of the line's fee that receipt adds
   * (`receiptsReleaseSchedule`: cash and TDS, credit notes and write-offs are not money, floor-rounded, never above the
   * whole), due seven days after that receipt. A partial receipt releases its share at once; what the live rows already
   * pay is never raised again and a day that grew after its row was raised gets the rest on a free day key
   * (`unraisedReceiptShares`), so the rows always total what the money received pays, once. The maturity of the joining is not needed.
   * `invoiceIds` limits it to the lines of those invoices (`raiseOnPayment`).
   */
  private async raiseOnReceipts(
    rule: RuleRow,
    today: string,
    invoiceIds: string[] | undefined,
    options: RaiseOptions = {},
  ): Promise<RaiseResult> {
    const paidLine = receivedLineWhere(this.prisma.invoice.fields, invoiceIds);
    let raised = 0;
    let noFee = 0;
    let cursor: string | undefined;
    // Page on, so joinings a term covers (skipped, never given a row here) cannot starve newer ones (T-2317).
    for (;;) {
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
            ...recipientJoinings(options),
            {
              OR: [
                { invoiceLines: { some: paidLine } },
                { submission: { invoiceLines: { some: paidLine } } },
              ],
            },
            {
              incentives: {
                none: {
                  ruleId: rule.id,
                  receiptOn: null,
                  status: { not: 'LAPSED' },
                },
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
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      const recruiterTerms = await loadRecruiterTerms(
        this.prisma,
        termPairs(joinings),
      );
      const held = await this.raisedReceipts(
        joinings.map((j) => j.id),
        rule.id,
      );
      const data: Prisma.IncentiveCreateManyInput[] = [];
      for (const joining of joinings) {
        const recipient = recipientOf(rule.roleScope, joining.submission.owner);
        if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
        if (leftOut(options, recipient.id)) continue;
        // A job term for this person is its own row (`raiseTerms`, T-2317).
        if (
          recruiterTerms.has(
            termKey(joining.submission.requirementId, recipient.id),
          )
        ) {
          continue;
        }
        const line =
          joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
        const basisPoints = rule.basisPoints;
        if (!line || basisPoints === null) continue;
        const mine = held.get(`${joining.id}|${recipient.id}`);
        if (mine?.whole) continue;
        const parts = receiptsReleaseSchedule(
          line.feePaise,
          line.invoice,
          receiptsOf(line),
          (fee) => percentOfFeePaise(fee, basisPoints),
        );
        for (const part of unraisedReceiptShares(parts, mine?.rows ?? [])) {
          if (part.feePaise < 1 || part.amountPaise < 1) {
            noFee += 1;
            continue;
          }
          data.push({
            ruleId: rule.id,
            recipientId: recipient.id,
            joiningId: joining.id,
            month: toDbDate(monthStartOf(fromDbDate(joining.joiningDate))),
            ruleName: rule.name,
            kind: 'PERCENT_OF_FEE',
            basisPoints,
            feePaise: part.feePaise,
            amountPaise: part.amountPaise,
            dueOn: toDbDate(part.dueOn),
            receiptOn: toDbDate(part.receiptOn),
          });
        }
      }
      raised += await this.insert(data);
      if (joinings.length < RAISE_BATCH) break;
      cursor = joinings[joinings.length - 1]?.id;
    }
    return { raised, noFee };
  }

  /**
   * The job terms' own incentives (T-2317, D-22317, FLOW-014): a recruiter's term pays on its own, with no rule, so
   * it never depends on a global rule covering the person. One `PENDING` row per joining and person (`ruleId` null,
   * `ruleName` "Job term"; `paidPairs`, the partial unique index and `skipDuplicates` keep it to one however many
   * rules match). The holders are the submission's Recruiter and their Team Lead where the job holds a term for them
   * (`termHolders`). A flat term prices a matured joining; a closure-slab term waits for the joining's month to end,
   * as a slab rule does; a percent-of-revenue term is raised only on client money received. The replacement of a
   * dropped placement whose incentive stands earns none (`coveredByOriginalTerm`). Joinings of the last
   * `INCENTIVE_LOOKBACK_MONTHS` months are read, in id pages. `invoiceIds` limits the receipts pass to those invoices
   * (`raiseOnPayment`) and skips the per-joining one.
   */
  private async raiseTerms(
    today: string,
    agencyId?: string,
    invoiceIds?: string[],
    options: RaiseOptions = {},
  ): Promise<RaiseResult[]> {
    const thisMonth = monthStartOf(today);
    const from = lookbackStart(thisMonth);
    const base: Prisma.JoiningWhereInput[] = [
      { joiningDate: { gte: toDbDate(from), lte: toDbDate(today) } },
      ...(agencyId
        ? [{ submission: { requirement: { client: { agencyId } } } }]
        : []),
      // A limited sweep reads only the joinings of jobs with a term its recipient holds and can be paid on (T-2497).
      ...recipientJoinings(options),
      coveredByOriginalTerm(),
    ];
    const results: RaiseResult[] = [];
    if (!invoiceIds) {
      const data: Prisma.IncentiveCreateManyInput[] = [];
      const slabCounts = new Map<string, number>();
      let cursor: string | undefined;
      for (;;) {
        const joinings = await this.prisma.joining.findMany({
          where: {
            AND: [
              // Joined, or dropped inside the replacement period under a Pro rata or Full client rule (T-2367a).
              PER_JOINING_RAISABLE,
              ...base,
              {
                submission: {
                  requirement: termHeldBy(PER_JOINING_TERM, options),
                },
              },
            ],
          },
          select: JOINING_SELECT,
          orderBy: { id: 'asc' },
          take: RAISE_BATCH,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        const terms = await loadRecruiterTerms(
          this.prisma,
          termPairs(joinings),
        );
        const paid = await this.paidPairs(joinings.map((j) => j.id));
        for (const joining of joinings) {
          const { owner, requirement, requirementId } = joining.submission;
          const joiningDay = fromDbDate(joining.joiningDate);
          const dueOn = incentiveDueOn(
            joiningDay,
            requirement.client.billingDays,
          );
          if (dueOn > today) continue;
          for (const { person, term } of termHolders(
            requirementId,
            owner,
            terms,
          )) {
            if (isReceiptTerm(term) || leftOut(options, person.id)) continue;
            const mine = paid.get(`${joining.id}|${person.id}`);
            // Already paid: only a closure slab can owe more, below.
            if (mine && term.kind !== 'CLOSURE_SLAB') continue;
            // A closure slab counts the month's joinings, so it waits for the month to end.
            if (
              term.kind === 'CLOSURE_SLAB' &&
              monthStartOf(joiningDay) >= thisMonth
            ) {
              continue;
            }
            const price = await this.termPrice(
              term,
              requirementId,
              person.id,
              joiningDay,
              slabCounts,
            );
            if (!price) continue;
            if (mine) {
              // The month's count grew (a joining recorded late): this joining is paid at the tier the month now
              // reaches, the difference raised as a top-up row (D-22464). Only the term's own rows count; a
              // rule's row or a dropped joining (its drop rule priced it) is left alone.
              const top = termTopUp(mine, joining.submission.stage, price);
              if (top) {
                data.push({
                  ruleId: null,
                  recipientId: person.id,
                  joiningId: joining.id,
                  month: toDbDate(monthStartOf(joiningDay)),
                  ruleName: TERM_RULE_NAME,
                  kind: 'PER_JOINING',
                  basisPoints: null,
                  ratePaise: price.ratePaise,
                  feePaise: null,
                  dueOn: toDbDate(dueOn),
                  ...top,
                });
              }
              continue;
            }
            // A dropped joining gets what its client's drop payout rule keeps (T-2367a).
            const kept = dropRaise(joining, price.amountPaise);
            if (!kept) continue;
            data.push({
              ruleId: null,
              recipientId: person.id,
              joiningId: joining.id,
              month: toDbDate(monthStartOf(joiningDay)),
              ruleName: TERM_RULE_NAME,
              kind: 'PER_JOINING',
              basisPoints: null,
              ratePaise: price.ratePaise,
              feePaise: null,
              dueOn: toDbDate(dueOn),
              ...kept,
            });
          }
        }
        if (joinings.length < RAISE_BATCH) break;
        cursor = joinings[joinings.length - 1]?.id;
      }
      results.push({ raised: await this.insert(data), noFee: 0 });
    }
    const paidLine = receivedLineWhere(this.prisma.invoice.fields, invoiceIds);
    const receiptData: Prisma.IncentiveCreateManyInput[] = [];
    let noFee = 0;
    let cursor: string | undefined;
    for (;;) {
      const joinings = await this.prisma.joining.findMany({
        where: {
          AND: [
            JOINED_JOINING,
            ...base,
            { submission: { requirement: termHeldBy(RECEIPT_TERM, options) } },
            {
              OR: [
                { invoiceLines: { some: paidLine } },
                { submission: { invoiceLines: { some: paidLine } } },
              ],
            },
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
        orderBy: { id: 'asc' },
        take: RAISE_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      const terms = await loadRecruiterTerms(this.prisma, termPairs(joinings));
      const held = await this.raisedReceipts(joinings.map((j) => j.id));
      for (const joining of joinings) {
        const line =
          joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
        if (!line) continue;
        for (const { person, term } of termHolders(
          joining.submission.requirementId,
          joining.submission.owner,
          terms,
        )) {
          if (!isReceiptTerm(term) || term.basisPoints === null) continue;
          if (leftOut(options, person.id)) continue;
          const mine = held.get(`${joining.id}|${person.id}`);
          if (mine?.whole) continue;
          const parts = receiptsReleaseSchedule(
            line.feePaise,
            line.invoice,
            receiptsOf(line),
            (fee) => termReceiptPaise(term, fee),
          );
          for (const part of unraisedReceiptShares(parts, mine?.rows ?? [])) {
            if (part.feePaise < 1 || part.amountPaise < 1) {
              noFee += 1;
              continue;
            }
            receiptData.push({
              ruleId: null,
              recipientId: person.id,
              joiningId: joining.id,
              month: toDbDate(monthStartOf(fromDbDate(joining.joiningDate))),
              ruleName: TERM_RULE_NAME,
              kind: 'PERCENT_OF_FEE',
              basisPoints: term.basisPoints,
              feePaise: part.feePaise,
              amountPaise: part.amountPaise,
              dueOn: toDbDate(part.dueOn),
              receiptOn: toDbDate(part.receiptOn),
            });
          }
        }
      }
      if (joinings.length < RAISE_BATCH) break;
      cursor = joinings[joinings.length - 1]?.id;
    }
    results.push({ raised: await this.insert(receiptData), noFee });
    return results;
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
      // Only a receipts rule pays on receipts; a job's percent term is forecast apart from the rules (T-2317).
      if (!this.onReceipts(rule) || rule.basisPoints === null) continue;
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
                  none: {
                    ruleId: rule.id,
                    receiptOn: null,
                    status: { not: 'LAPSED' },
                  },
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
        const held = await this.raisedReceipts(
          joinings.map((j) => j.id),
          rule.id,
        );
        for (const joining of joinings) {
          const recipient = recipientOf(
            rule.roleScope,
            joining.submission.owner,
          );
          if (recipient?.id !== person.id) continue;
          if (!creatorCovers(rule.createdBy, recipient)) continue;
          // A job term for this person is its own row, forecast below (T-2317).
          if (
            recruiterTerms.has(
              termKey(joining.submission.requirementId, recipient.id),
            )
          ) {
            continue;
          }
          const basisPoints = rule.basisPoints;
          // The line the raise would read: the joining's own, else the selection's.
          const line =
            joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
          if (!line) continue;
          // What is still to be collected is expected; each receipt day not raised yet is what `raiseOnReceipts` will
          // raise for it, due 7 days after it (T-2333).
          buckets.expectedPaise += receiptsForecastPaise(
            line.feePaise,
            line.invoice,
            basisPoints,
          );
          this.addUnraised(
            buckets,
            receiptsReleaseSchedule(
              line.feePaise,
              line.invoice,
              receiptsOf(line),
              (fee) => percentOfFeePaise(fee, basisPoints),
            ),
            held.get(`${joining.id}|${person.id}`),
            today,
          );
        }
        if (joinings.length < FORECAST_BATCH) break;
        cursor = joinings[joinings.length - 1]?.id;
      }
    }

    await this.forecastTerms(person, today, owingLine, buckets);
  }

  /**
   * What the person's percent-of-revenue job terms will pay (T-2317): the one forecast per joining and person whatever
   * the rules (a term row has no rule), on the same filters as the term pass of `raiseTerms`, so a raised row counts only
   * as that row (`paidPairs`).
   */
  private async forecastTerms(
    person: { id: string; agencyId: string },
    today: string,
    owingLine: Prisma.InvoiceLineWhereInput,
    buckets: EarningsBuckets,
  ): Promise<void> {
    const from = lookbackStart(monthStartOf(today));
    let cursor: string | undefined;
    for (;;) {
      const joinings = await this.prisma.joining.findMany({
        where: {
          AND: [
            JOINED_JOINING,
            { joiningDate: { gte: toDbDate(from), lte: toDbDate(today) } },
            {
              submission: {
                requirement: { client: { agencyId: person.agencyId } },
                owner: { OR: [{ id: person.id }, { reportsToId: person.id }] },
              },
            },
            { submission: { requirement: RECEIPT_TERM } },
            {
              OR: [
                { invoiceLines: { some: owingLine } },
                { submission: { invoiceLines: { some: owingLine } } },
              ],
            },
            coveredByOriginalTerm(),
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
      const terms = await loadRecruiterTerms(this.prisma, termPairs(joinings));
      const held = await this.raisedReceipts(joinings.map((j) => j.id));
      for (const joining of joinings) {
        const line =
          joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
        if (!line) continue;
        for (const holder of termHolders(
          joining.submission.requirementId,
          joining.submission.owner,
          terms,
        )) {
          const { term } = holder;
          if (holder.person.id !== person.id) continue;
          if (!isReceiptTerm(term) || term.basisPoints === null) continue;
          const mine = held.get(`${joining.id}|${person.id}`);
          if (mine?.whole) continue;
          buckets.expectedPaise += receiptsForecastPaise(
            line.feePaise,
            line.invoice,
            term.basisPoints,
          );
          this.addUnraised(
            buckets,
            receiptsReleaseSchedule(
              line.feePaise,
              line.invoice,
              receiptsOf(line),
              (fee) => termReceiptPaise(term, fee),
            ),
            mine,
            today,
          );
        }
      }
      if (joinings.length < FORECAST_BATCH) break;
      cursor = joinings[joinings.length - 1]?.id;
    }
  }

  private async raiseSlab(
    rule: RuleRow,
    today: string,
    options: RaiseOptions,
  ): Promise<RaiseResult> {
    const thisMonth = monthStartOf(today);
    const earliest = lookbackStart(thisMonth);
    const firstMonth = fromDbDate(rule.activeFrom);
    const from = firstMonth > earliest ? firstMonth : earliest;
    if (from >= thisMonth) return { raised: 0, noFee: 0 };
    // A person's month must be counted whole, so every page is read before the months are grouped.
    const joinings: JoiningRow[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.joining.findMany({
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
            // A month is still counted whole: every joining that can pay the recipient is theirs (T-2497).
            ...recipientJoinings(options),
          ],
        },
        select: JOINING_SELECT,
        orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
        take: RAISE_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      joinings.push(...page);
      if (page.length < RAISE_BATCH) break;
      cursor = page[page.length - 1]?.id;
    }
    /** A person's joinings in a month; the month waits until every one of them has matured. */
    const groups = new Map<
      string,
      { recipient: Person; month: string; count: number; dueOn: string }
    >();
    const recruiterTerms = await loadRecruiterTerms(
      this.prisma,
      termPairs(joinings),
    );
    for (const joining of joinings) {
      const { owner, requirement } = joining.submission;
      const recipient = recipientOf(rule.roleScope, owner);
      if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
      if (leftOut(options, recipient.id)) continue;
      const joiningDay = fromDbDate(joining.joiningDate);
      const month = monthStartOf(joiningDay);
      const dueOn = incentiveDueOn(joiningDay, requirement.client.billingDays);
      // The job's term for this person prices the joining, as its own row (`raiseTerms`, T-2317): not counted in the slab.
      if (
        recruiterTerms.has(
          termKey(joining.submission.requirementId, recipient.id),
        )
      ) {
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
    // The months already raised, recounted every sweep (D-22464): a month whose count grew is topped up.
    const held = new Map<string, HeldRow[]>();
    if (groups.size > 0) {
      const rows = await this.prisma.incentive.findMany({
        where: {
          ruleId: rule.id,
          joiningId: null,
          status: { not: 'LAPSED' },
          month: { gte: toDbDate(from), lt: toDbDate(thisMonth) },
          ...(options.recipient ? { recipientId: options.recipient.id } : {}),
        },
        select: HELD_SLAB_SELECT,
      });
      for (const row of rows) {
        const key = `${row.recipientId}|${fromDbDate(row.month)}`;
        held.set(key, [...(held.get(key) ?? []), row]);
      }
    }
    const data: Prisma.IncentiveCreateManyInput[] = [];
    for (const [key, group] of groups) {
      if (group.dueOn > today) continue;
      const ratePaise = slabRatePaise(rule.slabs, group.count);
      if (ratePaise === null) continue;
      const target = slabAmountPaise(ratePaise, group.count);
      if (target === null) {
        this.logger.warn(`Slab incentive of rule ${rule.id} is too large.`);
        continue;
      }
      const row = {
        ruleId: rule.id,
        recipientId: group.recipient.id,
        joiningId: null,
        month: toDbDate(group.month),
        ruleName: rule.name,
        kind: 'SLAB' as const,
        ratePaise,
        joiningCount: group.count,
        amountPaise: target,
        dueOn: toDbDate(group.dueOn),
      };
      const mine = held.get(key);
      if (!mine?.length) {
        data.push(row);
        continue;
      }
      // Raised before at a lower count: the difference to the tier the full count reaches, never a cut (D-22464).
      const top = slabTopUp(target, mine.map(heldSlabRow));
      if (top) data.push({ ...row, ...top });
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
        select: { id: true, topUpSeq: true },
      });
      if (rows.length > 0) {
        await tx.incentiveEvent.createMany({
          data: rows.map((row) => ({
            incentiveId: row.id,
            kind: 'RAISED' as const,
            fromStatus: null,
            toStatus: 'PENDING' as const,
            byId: null,
            // A slab top-up says why a second row of the month was raised (D-22464).
            ...(row.topUpSeq > 0 ? { note: SLAB_TOP_UP_NOTE } : {}),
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

/** The live invoice line a percent rule prices on (D-22465): the joining's own, else its selection's. */
function invoicedLine(joining: {
  invoiceLines: { feePaise: number }[];
  submission: { invoiceLines: { feePaise: number }[] };
}): { feePaise: number } | undefined {
  return joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
}

/** A held row as `slabTopUp` reads it. */
function heldSlabRow(row: HeldRow): HeldSlabRow {
  return {
    status: row.status,
    amountPaise: row.amountPaise,
    amountBeforeDropPaise: row.amountBeforeDropPaise,
    heldAt: row.heldAt,
    topUpSeq: row.topUpSeq,
  };
}

/**
 * The top-up a closure-slab term joining already paid owes at its month's tier (D-22464): only when every live
 * row of the person on it is the term's own whole-joining row and the joining is still Joined (a dropped one was priced
 * by its client's drop rule). `slabTopUp` keeps it from lowering or paying twice.
 */
function termTopUp(
  rows: HeldRow[],
  stage: string,
  price: { amountPaise: number },
): { amountPaise: number; topUpSeq: number } | null {
  if (stage === 'DROPPED') return null;
  if (rows.some((r) => r.ruleId !== null || r.receiptOn !== null)) return null;
  return slabTopUp(price.amountPaise, rows.map(heldSlabRow));
}
