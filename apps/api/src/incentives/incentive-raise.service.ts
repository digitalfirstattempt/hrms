import { Injectable, Logger } from '@nestjs/common';
import {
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
import type { Prisma } from '../generated/prisma/client.js';
import {
  closureCountOf,
  type ClosureMonth,
  closureMonth,
} from './closure-slab-count.js';
import { formatRupees } from '../payments/rupees.js';
import { claimSeats } from './incentive-expected.js';
import { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  percentOfFeePaise,
  receiptsReleaseSchedule,
  unraisedReceiptShares,
  type HeldReceiptRow,
  type ReceiptRaise,
  type ReceiptShare,
  slabAmountPaise,
  slabRatePaise,
  slabTopUp,
  type HeldSlabRow,
} from './incentive-amount.js';
import {
  coveredByOriginal,
  droppedOutsidePeriod,
  PER_JOINING_RAISABLE,
  sideOfIncentive,
  sideOfRole,
  STANDING_INCENTIVE,
} from './incentive-sync.js';
import {
  creatorCovers,
  dropRaise,
  invoicedLine,
  JOINING_SELECT,
  type JoiningRow,
  joiningDueOn,
  lookbackStart,
  onReceipts,
  PER_JOINING_SELECT,
  type Person,
  PERSON_CHAIN,
  recipientOf,
  RULE_SELECT,
  ruleJoiningPrice,
  type RuleRow,
  termPairs,
} from './incentive-price.js';
import {
  isReceiptTerm,
  loadRecruiterTerms,
  TERM_RULE_NAME,
  termHolders,
  termJoiningPrice,
  termKey,
  termReceiptPaise,
} from './incentive-term.js';
import {
  coveredByEarlier,
  heldByLater,
  LINKED_JOINING,
  linkedJoiningsOnInvoices,
  loadLinkedSeats,
  loadReceiptSeats,
  RECEIPT_LINE,
  type ReceiptLine,
  type ReceiptSeat,
  RECEIPTS_JOINING,
} from './seat-earner.js';
import { countsInSlab, type SettleSeats, SLAB_COUNTED } from './slab-seat.js';
import type { InvoiceReceipt } from '../vendor-payouts/payout-release.js';
import type { EarningsBuckets } from '../vendor-payouts/payout-earnings.js';
import { addIncentive, receiptsForecastPaise } from './incentive-earnings.js';

export { creatorCovers, dropRaise, recipientOf } from './incentive-price.js';

/** Joinings one rule reads in one sweep. A sweep that reaches it carries on at the next one (oldest first). */
const RAISE_BATCH = 2000;

/** Joinings `forecastOnReceipts` reads per batch. */
const FORECAST_BATCH = 500;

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

/** The note on the RAISED event of a slab top-up row (D-22464). */
export const SLAB_TOP_UP_NOTE =
  'Slab top-up: the month reached a higher count.';

/** What the RAISED event of a row says when it is less than its price, by joining and person. */
type RaiseNotes = Map<string, string>;

const noteKey = (row: { joiningId: string | null; recipientId: string }) =>
  `${row.joiningId}|${row.recipientId}`;

/** The note of an incentive raised for the rest of a seat (T-2544b). */
export function seatHeldNote(pricePaise: number, heldPaise: number): string {
  return `${formatRupees(heldPaise)} of this ${formatRupees(pricePaise)} stands on the replacement, so ${formatRupees(pricePaise - heldPaise)} is left: one seat pays one full amount.`;
}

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

/** A payment `raiseOnPayment` follows: its invoices, and every joining of the filled seats billed on one of them. */
type OnPayment = { invoiceIds: string[]; linkedIds: string[] };

/**
 * The joinings with a matching client invoice line (their own, or their selection's), and those of a filled seat, which
 * may be billed on another joining of the seat (T-2544): `loadReceiptSeats` picks its line. After a payment only the
 * seats billed on its invoices.
 */
function billedOrLinked(
  line: Prisma.InvoiceLineWhereInput,
  payment?: OnPayment,
): Prisma.JoiningWhereInput {
  return {
    OR: [
      { invoiceLines: { some: line } },
      { submission: { invoiceLines: { some: line } } },
      payment ? { id: { in: payment.linkedIds } } : LINKED_JOINING,
    ],
  };
}

/**
 * The client invoice line a joining's receipts are priced on: the seat's for the earner of a filled seat, the joining's
 * own (else its selection's) for one never replaced. None for a joining of a filled seat that another one earns on for
 * this side.
 */
function receiptLineOf(
  joining: {
    id: string;
    invoiceLines: ReceiptLine[];
    submission: { invoiceLines: ReceiptLine[] };
  },
  seat: ReceiptSeat | undefined,
  side: RuleRow['roleScope'],
): ReceiptLine | undefined {
  if (!seat) {
    return joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
  }
  const { earner, line } = seat.receipts[side];
  return earner === joining.id ? line : undefined;
}

/** These joinings and every other of their seats: a receipt one joining was paid for is never raised for another. */
function withSeats(
  joinings: { id: string }[],
  seats: ReadonlyMap<string, ReceiptSeat>,
): string[] {
  return [
    ...new Set(
      joinings.flatMap(({ id }) => [id, ...(seats.get(id)?.joiningIds ?? [])]),
    ),
  ];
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
/** The live rows of a joining, by joining id, with who gets each. */
type RaisedReceipts = Map<
  string,
  {
    recipientId: string;
    side: RuleRow['roleScope'];
    ruleId: string | null;
    /** Open or paid (`STANDING_INCENTIVE`): a rejected or cancelled row blocks only its own joining. */
    stands: boolean;
    /** Null on a row that covers the whole joining. */
    receipt: HeldReceiptRow | null;
  }[]
>;

/**
 * What stands against a person's receipts on a joining (T-2333): their own rows on it, and on a filled seat (T-2544) the
 * standing rows another joining of the seat has under the same rule (or a job term, for a term) for the same side, so a
 * receipt is paid once whoever got it first. A rejected or cancelled row of another joining paid nobody and takes nothing off.
 */
function heldReceipts(
  held: RaisedReceipts,
  joiningId: string,
  person: { id: string; role: Role },
  ruleId: string | null,
  seat: ReceiptSeat | undefined,
): HeldReceipts {
  const own = (held.get(joiningId) ?? []).filter(
    (row) => row.recipientId === person.id,
  );
  const others = (seat?.joiningIds ?? []).flatMap((id) =>
    id === joiningId
      ? []
      : (held.get(id) ?? []).filter(
          (row) =>
            row.stands &&
            row.ruleId === ruleId &&
            row.side === sideOfRole(person.role),
        ),
  );
  const rows = [...own, ...others];
  return {
    whole: rows.some((row) => row.receipt === null),
    rows: rows.flatMap((row) => row.receipt ?? []),
  };
}

/** What one person earns on one joining's receipts, as the sweep read it: `insertReceipts` prices it again under the lock. */
type ReceiptEarning = {
  joiningId: string;
  person: { id: string; role: Role };
  ruleId: string | null;
  seat: ReceiptSeat | undefined;
  parts: ReceiptShare[];
  /** The row's columns that no receipt changes. */
  row: Pick<
    Prisma.IncentiveCreateManyInput,
    'month' | 'ruleName' | 'basisPoints'
  >;
};

/** What the person is still owed on the joining's receipts against these held rows; nothing once a row covers it whole. */
function unraisedOf(
  earning: ReceiptEarning,
  held: RaisedReceipts,
): ReceiptRaise[] {
  const { joiningId, person, ruleId, seat, parts } = earning;
  const mine = heldReceipts(held, joiningId, person, ruleId, seat);
  return mine.whole ? [] : unraisedReceiptShares(parts, mine.rows);
}

/** Whether a part pays anything: one whose fee or amount is below one paisa is only counted (`noFee`). */
const isPayable = (part: { feePaise: number; amountPaise: number }) =>
  part.feePaise >= 1 && part.amountPaise >= 1;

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
    payment?: OnPayment,
    options: RaiseOptions = {},
  ) {
    if (payment) {
      // A payment only matters to a receipts rule; the term sweep reads the same invoices separately.
      return onReceipts(rule)
        ? [await this.raiseOnReceipts(rule, today, payment)]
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
    if (onReceipts(rule)) {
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
   * The live rows of the joinings (T-2333), as `heldReceipts` reads them: a row with no receipt day covers the whole
   * joining (a flat row, or a receipts row from before the per-receipt release), a row with one is a receipt row with
   * what it pays (the amount before a drop cut, so a cut is never raised again). The fee of a top-up row is the one its
   * first row already counts (`raiseDropRest`, T-2544), so it adds none. `ruleId` limits it to one rule's rows (a rule's
   * sweep); none reads every live row (the term sweep). `db` is the transaction when it reads under the joinings' lock.
   */
  private async raisedReceipts(
    joiningIds: string[],
    ruleId?: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<RaisedReceipts> {
    const held: RaisedReceipts = new Map();
    if (joiningIds.length === 0) return held;
    const rows = await db.incentive.findMany({
      where: {
        joiningId: { in: joiningIds },
        status: { not: 'LAPSED' },
        ...(ruleId ? { ruleId } : {}),
      },
      select: {
        joiningId: true,
        recipientId: true,
        recipient: { select: { role: true } },
        rule: { select: { roleScope: true } },
        status: true,
        ruleId: true,
        receiptOn: true,
        amountPaise: true,
        amountBeforeDropPaise: true,
        feePaise: true,
        topUpSeq: true,
      },
    });
    for (const row of rows) {
      if (!row.joiningId) continue;
      const entry = {
        recipientId: row.recipientId,
        side: sideOfIncentive(row),
        ruleId: row.ruleId,
        stands: STANDING_INCENTIVE.status.in.some((s) => s === row.status),
        receipt: row.receiptOn && {
          receiptOn: fromDbDate(row.receiptOn),
          amountPaise: row.amountBeforeDropPaise ?? row.amountPaise,
          feePaise: row.topUpSeq > 0 ? 0 : (row.feePaise ?? 0),
        },
      };
      held.set(row.joiningId, [...(held.get(row.joiningId) ?? []), entry]);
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
    mine: HeldReceipts,
    today: string,
  ): void {
    if (mine.whole) return;
    for (const part of unraisedReceiptShares(parts, mine.rows)) {
      if (!isPayable(part)) continue;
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

  /** What the slabs and the claims say of the seats of one agency's sweep or forecast (`claimSeats`, T-2544b). */
  private claims(agencyId: string, today: string): SettleSeats {
    return (seats) =>
      claimSeats(this.prisma, this.revisions, agencyId, seats, today);
  }

  /**
   * One joining's per-joining price under a flat or slab term; the closure slab counts the person's joinings on the job
   * in the joining's month (`closureMonth`; `cache` keeps one per person, job and month).
   */
  private async termPrice(
    term: PayoutTermValues,
    requirementId: string,
    person: { id: string; role: Role },
    joining: { id: string; joiningDay: string },
    cache: Map<string, ClosureMonth>,
    claim: SettleSeats,
  ) {
    const { joiningDay } = joining;
    let count = 1;
    if (term.kind === 'CLOSURE_SLAB') {
      const key = `${requirementId}|${person.id}|${monthStartOf(joiningDay)}`;
      let counted = cache.get(key);
      if (counted === undefined) {
        counted = await closureMonth(
          this.prisma,
          requirementId,
          person,
          joiningDay,
          claim,
        );
        cache.set(key, counted);
      }
      count = closureCountOf(counted, joining.id);
    }
    return termJoiningPrice(term, count);
  }

  /**
   * Raises the receipts-basis incentives (D-22155b) a payment just earned (T-2222a, D-22222a): for each live receipts rule
   * of the agency, the joinings whose paid line is on one of `invoiceIds` (or whose seat is billed there, T-2544), the way
   * the sweep would raise them. Called by the payment and receipt writes after their transaction commits, so a paid invoice has its incentive row without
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
      const payment: OnPayment = {
        invoiceIds,
        linkedIds: await linkedJoiningsOnInvoices(this.prisma, invoiceIds),
      };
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
        for (const one of await this.raiseRule(rule, today, payment)) {
          result.raised += one.raised;
          result.noFee += one.noFee;
        }
      }
      for (const one of await this.raiseTerms(today, agencyId, payment)) {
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
            // Joined, or dropped with the incentive still owed (T-2367a, T-2544).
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
            coveredByOriginal(rule.roleScope),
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
      const seats = await this.claims(
        rule.agencyId,
        today,
      )(
        await loadLinkedSeats(
          this.prisma,
          joinings.map((j) => j.id),
        ),
      );
      const notes: RaiseNotes = new Map();
      const data: Prisma.IncentiveCreateManyInput[] = [];
      for (const joining of joinings) {
        const { owner, requirement } = joining.submission;
        // An earlier joining of the seat has its incentive, however many replacements lie between (T-2544), its own or
        // its share of a monthly slab (T-2544a).
        if (coveredByEarlier(seats, joining.id, rule.roleScope)) continue;
        const recipient = recipientOf(rule.roleScope, owner);
        if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
        if (leftOut(options, recipient.id)) continue;
        const joiningDay = fromDbDate(joining.joiningDate);
        const dueOn = joiningDueOn(joining);
        if (dueOn > today) continue;
        // The job's term for this person prices the joining, as its own row (`raiseTerms`, T-2317).
        if (
          recruiterTerms.has(
            termKey(joining.submission.requirementId, recipient.id),
          )
        ) {
          continue;
        }
        const price = ruleJoiningPrice(
          rule,
          joining,
          terms?.get(requirement.client.id) ?? null,
        );
        if (price === 'NO_FEE') {
          noFee += 1;
          continue;
        }
        if (!price) continue;
        // A dropped joining gets what its client's drop payout rule keeps (T-2367a).
        const held = heldByLater(seats, joining.id, rule.roleScope);
        if (held >= price.amountPaise) continue;
        const kept = dropRaise(joining, price.amountPaise - held);
        if (!kept) continue;
        if (held > 0) {
          notes.set(
            noteKey({ joiningId: joining.id, recipientId: recipient.id }),
            seatHeldNote(price.amountPaise, held),
          );
        }
        data.push({
          ruleId: rule.id,
          recipientId: recipient.id,
          joiningId: joining.id,
          month: toDbDate(monthStartOf(joiningDay)),
          ruleName: rule.name,
          kind: rule.kind,
          basisPoints: rule.kind === 'PERCENT_OF_FEE' ? rule.basisPoints : null,
          ratePaise: rule.kind === 'PER_JOINING' ? rule.amountPaise : null,
          feePaise: price.feePaise,
          dueOn: toDbDate(dueOn),
          ...kept,
        });
      }
      raised += await this.insert(data, notes);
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
   * A drop does not stop it while the client owes the fee (`RECEIPTS_JOINING`), and a filled seat has one earner, on the
   * seat's own invoice line (`loadReceiptSeats`, T-2544). `payment` limits it to those invoices (`raiseOnPayment`).
   */
  private async raiseOnReceipts(
    rule: RuleRow,
    today: string,
    payment: OnPayment | undefined,
    options: RaiseOptions = {},
  ): Promise<RaiseResult> {
    const paidLine = receivedLineWhere(
      this.prisma.invoice.fields,
      payment?.invoiceIds,
    );
    let raised = 0;
    let noFee = 0;
    let cursor: string | undefined;
    // Page on, so joinings a term covers (skipped, never given a row here) cannot starve newer ones (T-2317).
    for (;;) {
      const joinings = await this.prisma.joining.findMany({
        where: {
          AND: [
            RECEIPTS_JOINING,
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
            billedOrLinked(paidLine, payment),
            {
              incentives: {
                none: {
                  ruleId: rule.id,
                  receiptOn: null,
                  status: { not: 'LAPSED' },
                },
              },
            },
            coveredByOriginal(rule.roleScope),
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
      const seats = await loadReceiptSeats(
        this.prisma,
        joinings.map((j) => j.id),
        this.claims(rule.agencyId, today),
      );
      const held = await this.raisedReceipts(
        withSeats(joinings, seats),
        rule.id,
      );
      const earnings: ReceiptEarning[] = [];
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
        const seat = seats.get(joining.id);
        const line = receiptLineOf(joining, seat, rule.roleScope);
        const basisPoints = rule.basisPoints;
        if (!line || basisPoints === null) continue;
        const earning: ReceiptEarning = {
          joiningId: joining.id,
          person: recipient,
          ruleId: rule.id,
          seat,
          parts: receiptsReleaseSchedule(
            line.feePaise,
            line.invoice,
            receiptsOf(line),
            (fee) => percentOfFeePaise(fee, basisPoints),
          ),
          row: {
            month: toDbDate(monthStartOf(fromDbDate(joining.joiningDate))),
            ruleName: rule.name,
            basisPoints,
          },
        };
        const unraised = unraisedOf(earning, held);
        noFee += unraised.filter((part) => !isPayable(part)).length;
        if (unraised.some(isPayable)) earnings.push(earning);
      }
      raised += await this.insertReceipts(earnings);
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
   * dropped placement whose incentive stands earns none (`coveredByEarlier`). Joinings of the last
   * `INCENTIVE_LOOKBACK_MONTHS` months are read, in id pages. `payment` limits the receipts pass to those invoices
   * (`raiseOnPayment`) and skips the per-joining one.
   */
  private async raiseTerms(
    today: string,
    agencyId: string,
    payment?: OnPayment,
    options: RaiseOptions = {},
  ): Promise<RaiseResult[]> {
    const thisMonth = monthStartOf(today);
    const from = lookbackStart(thisMonth);
    const base: Prisma.JoiningWhereInput[] = [
      { joiningDate: { gte: toDbDate(from), lte: toDbDate(today) } },
      { submission: { requirement: { client: { agencyId } } } },
      // A limited sweep reads only the joinings of jobs with a term its recipient holds and can be paid on (T-2497).
      ...recipientJoinings(options),
    ];
    const results: RaiseResult[] = [];
    const claim = this.claims(agencyId, today);
    if (!payment) {
      const data: Prisma.IncentiveCreateManyInput[] = [];
      const notes: RaiseNotes = new Map();
      const slabCounts = new Map<string, ClosureMonth>();
      let cursor: string | undefined;
      for (;;) {
        const joinings = await this.prisma.joining.findMany({
          where: {
            AND: [
              // Joined, or dropped with the incentive still owed (T-2367a, T-2544).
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
        const ids = joinings.map((j) => j.id);
        const paid = await this.paidPairs(ids);
        const seats = await claim(await loadLinkedSeats(this.prisma, ids));
        for (const joining of joinings) {
          const { owner, requirementId } = joining.submission;
          const joiningDay = fromDbDate(joining.joiningDate);
          const dueOn = joiningDueOn(joining);
          if (dueOn > today) continue;
          for (const { person, term } of termHolders(
            requirementId,
            owner,
            terms,
          )) {
            if (isReceiptTerm(term) || leftOut(options, person.id)) continue;
            const side = sideOfRole(person.role);
            if (coveredByEarlier(seats, joining.id, side)) continue;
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
            const priced = await this.termPrice(
              term,
              requirementId,
              person,
              { id: joining.id, joiningDay },
              slabCounts,
              claim,
            );
            if (!priced) continue;
            // Less what the replacement of someone back at Joined already has (T-2544b).
            const held = heldByLater(seats, joining.id, side);
            if (held >= priced.amountPaise) continue;
            const price = {
              ...priced,
              amountPaise: priced.amountPaise - held,
            };
            if (mine) {
              // The month's count grew (a joining recorded late): this joining is paid at the tier the month now
              // reaches, the difference raised as a top-up row (D-22464). Only the term's own rows count; a
              // rule's row or a joining dropped inside the period (its drop rule priced it) is left alone.
              const top = termTopUp(mine, joining, price);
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
            if (held > 0) {
              notes.set(
                noteKey({ joiningId: joining.id, recipientId: person.id }),
                seatHeldNote(priced.amountPaise, held),
              );
            }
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
      results.push({ raised: await this.insert(data, notes), noFee: 0 });
    }
    const paidLine = receivedLineWhere(
      this.prisma.invoice.fields,
      payment?.invoiceIds,
    );
    let raised = 0;
    let noFee = 0;
    let cursor: string | undefined;
    for (;;) {
      const joinings = await this.prisma.joining.findMany({
        where: {
          AND: [
            RECEIPTS_JOINING,
            ...base,
            { submission: { requirement: termHeldBy(RECEIPT_TERM, options) } },
            billedOrLinked(paidLine, payment),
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
      const seats = await loadReceiptSeats(
        this.prisma,
        joinings.map((j) => j.id),
        claim,
      );
      const held = await this.raisedReceipts(withSeats(joinings, seats));
      const earnings: ReceiptEarning[] = [];
      for (const joining of joinings) {
        const seat = seats.get(joining.id);
        for (const { person, term } of termHolders(
          joining.submission.requirementId,
          joining.submission.owner,
          terms,
        )) {
          if (!isReceiptTerm(term) || term.basisPoints === null) continue;
          if (leftOut(options, person.id)) continue;
          const side = sideOfRole(person.role);
          // A term takes a joining out of the slab, so a seat a slab paid is not paid again under one (T-2545f).
          if (seat?.slab[side]) continue;
          const line = receiptLineOf(joining, seat, side);
          if (!line) continue;
          const earning: ReceiptEarning = {
            joiningId: joining.id,
            person,
            ruleId: null,
            seat,
            parts: receiptsReleaseSchedule(
              line.feePaise,
              line.invoice,
              receiptsOf(line),
              (fee) => termReceiptPaise(term, fee),
            ),
            row: {
              month: toDbDate(monthStartOf(fromDbDate(joining.joiningDate))),
              ruleName: TERM_RULE_NAME,
              basisPoints: term.basisPoints,
            },
          };
          const unraised = unraisedOf(earning, held);
          noFee += unraised.filter((part) => !isPayable(part)).length;
          if (unraised.some(isPayable)) earnings.push(earning);
        }
      }
      raised += await this.insertReceipts(earnings);
      if (joinings.length < RAISE_BATCH) break;
      cursor = joinings[joinings.length - 1]?.id;
    }
    results.push({ raised, noFee });
    return results;
  }

  /**
   * What the live receipts-basis rules will pay a person on joinings they have not raised yet (T-2222, D-22222), added to
   * their `buckets`: per rule, each joining the rule's raise would pay this person (`recipientOf`, `creatorCovers`,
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
      if (!onReceipts(rule) || rule.basisPoints === null) continue;
      let cursor: string | undefined;
      for (;;) {
        const joinings = await this.prisma.joining.findMany({
          where: {
            AND: [
              RECEIPTS_JOINING,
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
              billedOrLinked(owingLine),
              {
                incentives: {
                  none: {
                    ruleId: rule.id,
                    receiptOn: null,
                    status: { not: 'LAPSED' },
                  },
                },
              },
              coveredByOriginal(rule.roleScope),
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
        const seats = await loadReceiptSeats(
          this.prisma,
          joinings.map((j) => j.id),
          this.claims(rule.agencyId, today),
        );
        const held = await this.raisedReceipts(
          withSeats(joinings, seats),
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
          // The line the raise would read: the seat's, else the joining's own or its selection's.
          const seat = seats.get(joining.id);
          const line = receiptLineOf(joining, seat, rule.roleScope);
          if (!line) continue;
          const mine = heldReceipts(held, joining.id, recipient, rule.id, seat);
          if (mine.whole) continue;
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
            mine,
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
            RECEIPTS_JOINING,
            { joiningDate: { gte: toDbDate(from), lte: toDbDate(today) } },
            {
              submission: {
                requirement: { client: { agencyId: person.agencyId } },
                owner: { OR: [{ id: person.id }, { reportsToId: person.id }] },
              },
            },
            { submission: { requirement: RECEIPT_TERM } },
            billedOrLinked(owingLine),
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
      const seats = await loadReceiptSeats(
        this.prisma,
        joinings.map((j) => j.id),
        this.claims(person.agencyId, today),
      );
      const held = await this.raisedReceipts(withSeats(joinings, seats));
      for (const joining of joinings) {
        const seat = seats.get(joining.id);
        for (const holder of termHolders(
          joining.submission.requirementId,
          joining.submission.owner,
          terms,
        )) {
          const { term } = holder;
          if (holder.person.id !== person.id) continue;
          if (!isReceiptTerm(term) || term.basisPoints === null) continue;
          const side = sideOfRole(holder.person.role);
          if (seat?.slab[side]) continue;
          const line = receiptLineOf(joining, seat, side);
          if (!line) continue;
          const mine = heldReceipts(
            held,
            joining.id,
            holder.person,
            null,
            seat,
          );
          if (mine.whole) continue;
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
            // A drop outside the replacement period still counts: the client owes its fee (T-2544). A replaced joining is
            // read too: the month that counted it keeps it (T-2544a).
            SLAB_COUNTED,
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
    const recruiterTerms = await loadRecruiterTerms(
      this.prisma,
      termPairs(joinings),
    );
    // One seat counts once per side, whichever rule or month counted it (T-2544a, D-22550), and not when another joining of
    // it has an incentive per joining (T-2545f).
    const slabs = await this.claims(
      rule.agencyId,
      today,
    )(
      await loadLinkedSeats(
        this.prisma,
        joinings.map((j) => j.id),
      ),
    );
    const counted: SlabMember[] = [];
    for (const joining of joinings) {
      const { owner } = joining.submission;
      const recipient = recipientOf(rule.roleScope, owner);
      if (!recipient || !creatorCovers(rule.createdBy, recipient)) continue;
      if (leftOut(options, recipient.id)) continue;
      // The job's term for this person prices the joining, as its own row (`raiseTerms`, T-2317): not counted in the slab.
      if (
        recruiterTerms.has(
          termKey(joining.submission.requirementId, recipient.id),
        )
      ) {
        continue;
      }
      if (!countsInSlab(slabs, joining, rule, recipient.id)) continue;
      counted.push({
        id: joining.id,
        seat: slabs.get(joining.id)?.joiningIds ?? [joining.id],
        recipient,
        month: monthStartOf(fromDbDate(joining.joiningDate)),
        dueOn: joiningDueOn(joining),
      });
    }
    // The months already raised, recounted every sweep (D-22464): a month whose count grew is topped up.
    const held = new Map<string, HeldRow[]>();
    if (counted.length > 0) {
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
    // Oldest month first: of a seat with two people at Joined (the dropped one came back) and no slab yet, the month
    // raised first takes the seat, and a month that pays nothing leaves it to the next (T-2544a).
    const taken = new Set<string>();
    const months = [...new Set(counted.map((m) => m.month))].sort();
    for (const month of months) {
      const groups = slabGroups(
        counted.filter((m) => m.month === month),
        taken,
      );
      for (const [key, group] of groups) {
        const row = this.slabRow(rule, group, month, held.get(key), today);
        if (!row) continue;
        data.push(row);
        for (const id of group.members.flatMap((m) => m.seat)) taken.add(id);
      }
    }
    return { raised: await this.insert(data), noFee: 0 };
  }

  /** The row a person's slab month owes now: its first one, the top-up of a grown count, or none. */
  private slabRow(
    rule: RuleRow,
    group: SlabGroup,
    month: string,
    held: HeldRow[] | undefined,
    today: string,
  ): Prisma.IncentiveCreateManyInput | null {
    if (group.dueOn > today) return null;
    const count = group.members.length;
    const ratePaise = slabRatePaise(rule.slabs, count);
    if (ratePaise === null) return null;
    const target = slabAmountPaise(ratePaise, count);
    if (target === null) {
      this.logger.warn(`Slab incentive of rule ${rule.id} is too large.`);
      return null;
    }
    const row = {
      ruleId: rule.id,
      recipientId: group.recipient.id,
      joiningId: null,
      month: toDbDate(month),
      ruleName: rule.name,
      kind: 'SLAB' as const,
      ratePaise,
      joiningCount: count,
      amountPaise: target,
      dueOn: toDbDate(group.dueOn),
    };
    if (!held?.length) return row;
    // Raised before at a lower count: the difference to the tier the full count reaches, never a cut (D-22464).
    const top = slabTopUp(target, held.map(heldSlabRow));
    return top ? { ...row, ...top } : null;
  }

  /**
   * Writes the receipts rows of one page (T-2435aa, D-22333). The rest of a grown day goes on the next free day key, so
   * two raises that read different receipts would write it on two keys and the unique index would let both in. So the
   * joinings (with their seats) are locked in id order, their live rows are read again and what is owed is counted
   * against those: a raise that waited sees what the other one wrote and adds only what its own receipts still owe.
   */
  private async insertReceipts(earnings: ReceiptEarning[]): Promise<number> {
    const [first] = earnings;
    if (!first) return 0;
    const ids = [
      ...new Set(
        earnings.flatMap((e) => [e.joiningId, ...(e.seat?.joiningIds ?? [])]),
      ),
    ];
    return this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express it. The read after it is its own statement, so it sees what was committed meanwhile.
      await tx.$queryRaw`SELECT "id" FROM "joinings" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR NO KEY UPDATE`;
      const held = await this.raisedReceipts(
        ids,
        first.ruleId ?? undefined,
        tx,
      );
      const data = earnings.flatMap((earning) =>
        unraisedOf(earning, held)
          .filter(isPayable)
          .map((part) => ({
            ...earning.row,
            ruleId: earning.ruleId,
            recipientId: earning.person.id,
            joiningId: earning.joiningId,
            kind: 'PERCENT_OF_FEE' as const,
            feePaise: part.feePaise,
            amountPaise: part.amountPaise,
            dueOn: toDbDate(part.dueOn),
            receiptOn: toDbDate(part.receiptOn),
          })),
      );
      return this.write(tx, data);
    });
  }

  /** Writes new rows and their RAISED events together; a row that already exists is skipped and gets no event. */
  private async insert(
    data: Prisma.IncentiveCreateManyInput[],
    notes: RaiseNotes = new Map(),
  ): Promise<number> {
    if (data.length === 0) return 0;
    return this.prisma.$transaction((tx) => this.write(tx, data, notes));
  }

  private async write(
    tx: Prisma.TransactionClient,
    data: Prisma.IncentiveCreateManyInput[],
    notes: RaiseNotes = new Map(),
  ): Promise<number> {
    if (data.length === 0) return 0;
    const rows = await tx.incentive.createManyAndReturn({
      data,
      skipDuplicates: true,
      select: {
        id: true,
        topUpSeq: true,
        joiningId: true,
        recipientId: true,
      },
    });
    if (rows.length > 0) {
      await tx.incentiveEvent.createMany({
        data: rows.map((row) => ({
          incentiveId: row.id,
          kind: 'RAISED' as const,
          fromStatus: null,
          toStatus: 'PENDING' as const,
          byId: null,
          // A slab top-up says why a second row of the month was raised (D-22464), the rest of a seat why it is less.
          ...(row.topUpSeq > 0
            ? { note: SLAB_TOP_UP_NOTE }
            : notes.has(noteKey(row))
              ? { note: notes.get(noteKey(row)) }
              : {}),
        })),
      });
    }
    return rows.length;
  }
}

/** A joining a slab rule counts, with its seat from first to last (itself alone when nobody was replaced). */
type SlabMember = {
  id: string;
  seat: readonly string[];
  recipient: Person;
  month: string;
  dueOn: string;
};

/** A person's joinings in a month; the month waits until every one of them has matured. */
type SlabGroup = {
  recipient: Person;
  dueOn: string;
  members: SlabMember[];
};

/**
 * One month's joinings by `person|month`, without one whose seat an earlier month of this sweep took. Of two of a seat in
 * the same month `countsInSlab` lets one through.
 */
function slabGroups(
  members: readonly SlabMember[],
  taken: ReadonlySet<string>,
): Map<string, SlabGroup> {
  const groups = new Map<string, SlabGroup>();
  for (const member of members) {
    if (taken.has(member.id)) continue;
    const key = `${member.recipient.id}|${member.month}`;
    const group = groups.get(key);
    if (group) {
      group.members.push(member);
      if (member.dueOn > group.dueOn) group.dueOn = member.dueOn;
    } else {
      groups.set(key, {
        recipient: member.recipient,
        dueOn: member.dueOn,
        members: [member],
      });
    }
  }
  return groups;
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
 * row of the person on it is the term's own whole-joining row and the joining is still Joined, or dropped outside the
 * replacement period (T-2544). One dropped inside it was priced by its client's drop rule. `slabTopUp` keeps it from
 * lowering or paying twice.
 */
function termTopUp(
  rows: HeldRow[],
  joining: Parameters<typeof droppedOutsidePeriod>[0],
  price: { amountPaise: number },
): { amountPaise: number; topUpSeq: number } | null {
  if (joining.submission.stage === 'DROPPED' && !droppedOutsidePeriod(joining))
    return null;
  if (rows.some((r) => r.ruleId !== null || r.receiptOn !== null)) return null;
  return slabTopUp(price.amountPaise, rows.map(heldSlabRow));
}
