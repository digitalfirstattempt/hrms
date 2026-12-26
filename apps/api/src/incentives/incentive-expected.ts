import { isOwner, type CommercialTerms, type Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { peopleScope } from '../common/data-scope.js';
import {
  daysBetween,
  fromDbDate,
  indiaDay,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  PERSON_SELECT,
  type PersonSummary,
} from '../common/person-summary.response.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { percentOfFeePaise } from './incentive-amount.js';
import { receiptsForecastPaise } from './incentive-earnings.js';
import {
  creatorCovers,
  dropRaise,
  incentiveFeePaise,
  JOINING_SELECT,
  joiningDueOn,
  lookbackStart,
  onReceipts,
  type Person,
  PERSON_CHAIN,
  readsPayoutOf,
  recipientOf,
  RULE_SELECT,
  ruleJoiningPrice,
  type RuleRow,
  termPairs,
} from './incentive-price.js';
import {
  droppedOutsidePeriod,
  INCENTIVE_SIDES,
  PER_JOINING_RAISABLE,
} from './incentive-sync.js';
import {
  isReceiptTerm,
  loadRecruiterTerms,
  TERM_RULE_NAME,
  termJoiningPrice,
  termKey,
  termReceiptPaise,
  type RecruiterTerms,
} from './incentive-term.js';
import { closureCountOf, closureMonth } from './closure-slab-count.js';
import {
  coveredByEarlier,
  heldByLater,
  type LinkedSeat,
  loadLinkedSeats,
  loadReceiptSeats,
  type ReceiptSeat,
  RECEIPTS_JOINING,
  type SeatReceipts,
} from './seat-earner.js';
import {
  loadSlabSeats,
  type SettleSeats,
  type SlabSeats,
} from './slab-seat.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/**
 * Where an incentive not raised yet stands (T-2514, D-22514): EXPECTED has an amount and a due day; WAITS_FOR_CLIENT is
 * paid on the client's money, so it has no due day; NO_FEE is a percent of a fee nobody has set yet, so it has no amount.
 */
export const EXPECTED_STATES = [
  'EXPECTED',
  'WAITS_FOR_CLIENT',
  'NO_FEE',
] as const;
export type ExpectedState = (typeof EXPECTED_STATES)[number];

/** One incentive the raise has not written yet: who gets it on a joining, under which rule, how much and when. */
export type ExpectedIncentive = {
  recipient: PersonSummary;
  ruleName: string;
  state: ExpectedState;
  amountPaise: number | null;
  /** `YYYY-MM-DD`: `joiningDueOn`, as the raise writes it. */
  dueOn: string | null;
  /** Days from today (India) to `dueOn`; 0 or less while it is due and the next sweep has not raised it yet. */
  dueInDays: number | null;
};

/** The expected incentives of one joining as one line of money: what Lineups and Joinings show beside the raised amount. */
export type ExpectedMoney = {
  expectedPaise: number | null;
  expectedDueOn: string | null;
  expectedDueInDays: number | null;
  expectedState: ExpectedState | null;
  expectedWaitingPaise: number | null;
};

export const NOTHING_EXPECTED: ExpectedMoney = {
  expectedPaise: null,
  expectedDueOn: null,
  expectedDueInDays: null,
  expectedState: null,
  expectedWaitingPaise: null,
};

/**
 * One joining's expected incentives together (T-2514): the state that says most (a dated amount, then one that waits for
 * the client, then no fee), the amounts of that state added, and the earliest due day. What waits for the client beside a
 * dated amount is `expectedWaitingPaise`, never in the dated sum: it does not come on that day. Never added to a raised
 * amount.
 */
export function expectedMoneyOf(
  lines: readonly ExpectedIncentive[] | undefined,
): ExpectedMoney {
  if (!lines?.length) return NOTHING_EXPECTED;
  const state = EXPECTED_STATES.find((s) => lines.some((l) => l.state === s));
  const dated = lines.filter((line) => line.dueOn !== null);
  const first = dated.reduce<ExpectedIncentive | null>(
    (min, line) =>
      min === null || (line.dueInDays ?? 0) < (min.dueInDays ?? 0) ? line : min,
    null,
  );
  return {
    expectedPaise: state ? sumOfState(lines, state) : null,
    expectedDueOn: first?.dueOn ?? null,
    expectedDueInDays: first?.dueInDays ?? null,
    expectedState: state ?? null,
    expectedWaitingPaise:
      state === 'EXPECTED' ? sumOfState(lines, 'WAITS_FOR_CLIENT') : null,
  };
}

/** The amounts of the lines in one state added; null with no amount in it. */
function sumOfState(
  lines: readonly ExpectedIncentive[],
  state: ExpectedState,
): number | null {
  const amounts = lines.flatMap((line) =>
    line.state === state && line.amountPaise !== null ? [line.amountPaise] : [],
  );
  return amounts.length === 0 ? null : amounts.reduce((sum, a) => sum + a, 0);
}

/** The placement's live invoice line with what its invoice still owes, for a receipts-basis amount. */
const OWED_LINE = {
  where: { archivedAt: null, invoice: { status: 'ISSUED' } },
  select: {
    feePaise: true,
    invoice: {
      select: { totalPaise: true, settledPaise: true, offsetPaise: true },
    },
  },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/** What pricing one joining needs: the raise's own columns, the owed line and the names. */
const EXPECTED_SELECT = {
  ...JOINING_SELECT,
  invoiceLines: OWED_LINE,
  submission: {
    select: {
      ...JOINING_SELECT.submission.select,
      invoiceLines: OWED_LINE,
      owner: {
        select: {
          ...PERSON_CHAIN,
          ...PERSON_SELECT,
          reportsTo: {
            select: { ...PERSON_CHAIN.reportsTo.select, ...PERSON_SELECT },
          },
        },
      },
    },
  },
} satisfies Prisma.JoiningSelect;

type ExpectedJoining = Prisma.JoiningGetPayload<{
  select: typeof EXPECTED_SELECT;
}>;

/** A row the raise already wrote (not lapsed), whatever its status: a rejected or cancelled one blocks a new one too. */
type HeldRow = {
  joiningId: string | null;
  recipientId: string;
  ruleId: string | null;
  receiptOn: Date | null;
};

type Source =
  | { rule: RuleRow; term?: undefined }
  | { rule?: undefined; term: NonNullable<ReturnType<RecruiterTerms['get']>> };

type Draft = {
  joining: ExpectedJoining;
  person: PersonSummary;
  scope: RuleRow['roleScope'];
  seat: SeatReceipts | undefined;
} & Source;

/** The agency's live flat and percent rules, as the raise reads them; at most `INCENTIVE_RULES_MAX` are live. */
function liveRules(
  prisma: PrismaService,
  agencyId: string,
  today: string,
): Promise<RuleRow[]> {
  return prisma.incentiveRule.findMany({
    where: {
      agencyId,
      archivedAt: null,
      active: true,
      activeFrom: { lte: toDbDate(today) },
      kind: { in: ['PER_JOINING', 'PERCENT_OF_FEE'] },
    },
    select: RULE_SELECT,
    orderBy: { id: 'asc' },
  });
}

/** The invoice line a joining is priced on: of a filled seat the seat's (T-2544), else its own or its selection's. */
function lineOf({ joining, seat }: Pick<Draft, 'joining' | 'seat'>) {
  return seat
    ? seat.line
    : (joining.invoiceLines[0] ?? joining.submission.invoiceLines[0]);
}

/** Not replaced: the raise writes a joining's per-joining incentive only then (`PER_JOINING_RAISABLE`). */
function holdsSeat(joining: ExpectedJoining): boolean {
  return (
    joining.submission.stage === 'JOINED' ||
    joining.replacementCases.every((c) => c.status !== 'FULFILLED')
  );
}

/**
 * Whether the client's receipts pay on this joining (`RECEIPTS_JOINING`, `loadReceiptSeats`): of a filled seat only its
 * earner; else Joined, or dropped with the fee still owed (outside the period, or inside it at a Full client).
 */
function earnsReceipts(
  joining: ExpectedJoining,
  seat: SeatReceipts | undefined,
): boolean {
  if (seat) return seat.earner === joining.id;
  const { stage, requirement } = joining.submission;
  return (
    stage === 'JOINED' ||
    droppedOutsidePeriod(joining) ||
    requirement.client.dropPayoutRule === 'FULL'
  );
}

/** Whether pricing this draft needs the client's terms in force: a percent on a joining with no invoice line. */
function needsTerms(draft: Draft): boolean {
  const { rule, term } = draft;
  return (
    !lineOf(draft) &&
    (term ? isReceiptTerm(term) : rule.kind === 'PERCENT_OF_FEE')
  );
}

/**
 * What a receipts-basis source has still to pay: on an invoiced joining the share of the fee not received yet
 * (`receiptsForecastPaise`, as the Expected figure of My incentives), before that the share of the fee it will be
 * invoiced at. Null with no fee.
 */
function waitingPaise(
  draft: Draft,
  terms: CommercialTerms | null,
  basisPoints: number,
  amountOf: (feePaise: number) => number,
): number | null {
  const line = lineOf(draft);
  if (line) {
    return line.feePaise < 1
      ? null
      : receiptsForecastPaise(line.feePaise, line.invoice, basisPoints);
  }
  const feePaise = incentiveFeePaise(draft.joining, terms);
  return feePaise === null || feePaise < 1 ? null : amountOf(feePaise);
}

/** Whether a draft is paid on the client's receipts, not once per joining. */
function byReceipts({ rule, term }: Draft): boolean {
  return term ? isReceiptTerm(term) : onReceipts(rule);
}

/**
 * Prices one draft by the raise's own functions; null when it would pay nothing. `held` is what a later joining of the
 * seat has already (`heldByLater`), `count` the month's joinings of a closure-slab term.
 */
function price(
  draft: Draft,
  terms: CommercialTerms | null,
  today: string,
  held: number,
  count: number,
): ExpectedIncentive | null {
  const { joining, person, rule, term } = draft;
  const base = {
    recipient: person,
    ruleName: rule ? rule.name : TERM_RULE_NAME,
  };
  const undated = { dueOn: null, dueInDays: null };
  const noFee = {
    ...base,
    ...undated,
    state: 'NO_FEE' as const,
    amountPaise: null,
  };
  const basisPoints = term ? term.basisPoints : rule.basisPoints;
  if (byReceipts(draft)) {
    if (basisPoints === null) return null;
    const amountPaise = waitingPaise(draft, terms, basisPoints, (fee) =>
      term ? termReceiptPaise(term, fee) : percentOfFeePaise(fee, basisPoints),
    );
    if (amountPaise === null) return noFee;
    return amountPaise < 1
      ? null
      : { ...base, ...undated, state: 'WAITS_FOR_CLIENT', amountPaise };
  }
  const priced = term
    ? termJoiningPrice(term, count)
    : ruleJoiningPrice(rule, joining, terms);
  if (!priced) return null;
  if (priced === 'NO_FEE') return noFee;
  // A dropped joining is raised at what its client's drop payout rule keeps, or in full outside the period (T-2544).
  if (held >= priced.amountPaise) return null;
  const kept = dropRaise(joining, priced.amountPaise - held);
  if (!kept) return null;
  const dueOn = joiningDueOn(joining);
  return {
    ...base,
    state: 'EXPECTED',
    amountPaise: kept.amountPaise,
    dueOn,
    dueInDays: daysBetween(today, dueOn),
  };
}

/**
 * What the raise will write for these joinings and has not yet (T-2514, D-22514), by joining id: read only, never written
 * and in no total. Only a joining dated today or earlier has any: Joined, or dropped with an incentive the raise still
 * writes (`PER_JOINING_RAISABLE`, `RECEIPTS_JOINING`, T-2544), at the amount it will be raised at (`dropRaise`).
 * The people and the price are the raise's (`recipientOf`, `creatorCovers`, `ruleJoiningPrice`, `termJoiningPrice`,
 * `joiningDueOn`): the job's term for a person comes before every rule, and per rule (or term) and person any row not
 * lapsed takes the expected one's place, a rejected or cancelled one included. A monthly or closure slab is not here:
 * `slabJoiningIds` labels it. `reads` limits the people to those whose payouts the caller reads.
 * Page-bounded: `joiningIds` must come from rows the caller already read in scope; the queries do not grow with them.
 */
export async function expectedIncentivesOf(
  prisma: PrismaService,
  revisions: Pick<FeeRevisionsService, 'applyInForce'>,
  caller: Caller,
  joiningIds: readonly string[],
  now: Date = new Date(),
  reads: (
    caller: { id: string; role: Role },
    person: Person,
  ) => boolean = readsPayoutOf,
): Promise<Map<string, ExpectedIncentive[]>> {
  const today = indiaDay(now);
  const lines = await linesOf(prisma, revisions, caller.agencyId, today, {
    joiningIds,
    reads: (person) => reads(caller, person),
    seatsOf: (ids) =>
      loadReceiptSeats(prisma, ids, (seats) =>
        claimSeats(prisma, revisions, caller.agencyId, seats, today),
      ),
  });
  const result = new Map<string, ExpectedIncentive[]>();
  for (const { joiningId, line } of lines) {
    result.set(joiningId, [...(result.get(joiningId) ?? []), line]);
  }
  return result;
}

/** One expected incentive with whose joining and side it is, and whether the client's receipts pay it. */
type ExpectedLine = {
  joiningId: string;
  scope: RuleRow['roleScope'];
  receipts: boolean;
  /** When the rule that pays it was made; null for a job term. */
  since: Date | null;
  line: ExpectedIncentive;
};

/**
 * What `expectedIncentivesOf` shows, before it is put by joining. `claiming` asks who may still earn per joining, for
 * `claimSeats`: receipts are left out, and a closure-slab term is priced at its month's count so far.
 */
async function linesOf(
  prisma: PrismaService,
  revisions: Pick<FeeRevisionsService, 'applyInForce'>,
  agencyId: string,
  today: string,
  ask: {
    joiningIds: readonly string[];
    reads: (person: Person) => boolean;
    seatsOf: (
      ids: string[],
    ) => Promise<ReadonlyMap<string, LinkedSeat | ReceiptSeat>>;
    claiming?: boolean;
  },
): Promise<ExpectedLine[]> {
  const { joiningIds, claiming = false } = ask;
  if (joiningIds.length === 0) return [];
  const joinings = await prisma.joining.findMany({
    where: {
      AND: [
        { id: { in: [...joiningIds] } },
        { OR: [PER_JOINING_RAISABLE, RECEIPTS_JOINING] },
        { joiningDate: { lte: toDbDate(today) } },
        { submission: { requirement: { client: inAgency({ agencyId }) } } },
      ],
    },
    select: EXPECTED_SELECT,
  });
  const members = joinings.flatMap((joining) => {
    const { owner } = joining.submission;
    return INCENTIVE_SIDES.flatMap((scope) => {
      const person = recipientOf(scope, owner);
      if (!person || !ask.reads(person)) return [];
      const named = scope === 'TL' && owner.reportsTo ? owner.reportsTo : owner;
      return [
        {
          joining,
          scope,
          person,
          named: { id: named.id, name: named.name, role: named.role },
        },
      ];
    });
  });
  if (members.length === 0) return [];
  const ids = [...new Set(members.map((m) => m.joining.id))];
  const [rules, terms, held, seats] = await Promise.all([
    liveRules(prisma, agencyId, today),
    loadRecruiterTerms(prisma, termPairs(members.map((m) => m.joining))),
    prisma.incentive.findMany({
      where: {
        joiningId: { in: ids },
        status: { not: 'LAPSED' },
      },
      select: {
        joiningId: true,
        recipientId: true,
        ruleId: true,
        receiptOn: true,
      },
    }),
    ask.seatsOf(ids),
  ]);
  const earliest = lookbackStart(monthStartOf(today));
  const drafts = members.flatMap(({ joining, scope, person, named }) => {
    const { requirementId, requirement } = joining.submission;
    const day = fromDbDate(joining.joiningDate);
    const linked = seats.get(joining.id);
    const seat =
      linked && 'receipts' in linked ? linked.receipts[scope] : undefined;
    /** Whether the raise pays this joining at all, on the day it falls due or on the client's receipts. */
    const pays = (receipts: boolean) =>
      receipts
        ? !claiming && earnsReceipts(joining, seat)
        : holdsSeat(joining) && !coveredByEarlier(seats, joining.id, scope);
    const onJoining = held.filter((row) => row.joiningId === joining.id);
    const term = terms.get(termKey(requirementId, person.id));
    if (term) {
      if (day < earliest || (term.kind === 'CLOSURE_SLAB' && !claiming)) {
        return [];
      }
      if (!pays(isReceiptTerm(term))) return [];
      // A term takes a joining out of the slab, so a seat a slab paid is not paid again under one (T-2545f).
      if (isReceiptTerm(term) && linked?.slab[scope]) return [];
      const mine = onJoining.filter((row) => row.recipientId === person.id);
      return blocks(mine, isReceiptTerm(term))
        ? []
        : [{ joining, person: named, scope, seat, term }];
    }
    return rules.flatMap((rule): Draft[] => {
      const covers =
        rule.roleScope === scope &&
        (rule.clientId === null || rule.clientId === requirement.client.id) &&
        fromDbDate(rule.activeFrom) <= day &&
        creatorCovers(rule.createdBy, person) &&
        pays(onReceipts(rule));
      if (!covers) return [];
      // One row per rule and joining, whoever it was raised for (the raise's own filter).
      const ofRule = onJoining.filter((row) => row.ruleId === rule.id);
      return blocks(ofRule, onReceipts(rule))
        ? []
        : [{ joining, person: named, scope, seat, rule }];
    });
  });
  const unpriced = drafts.filter(needsTerms);
  const inForce =
    unpriced.length === 0
      ? null
      : await revisions.applyInForce(
          unpriced.map((d) => d.joining.submission.requirement.client),
          today,
        );
  const lines: ExpectedLine[] = [];
  for (const draft of drafts) {
    const { joining, scope, person, term, rule } = draft;
    const { client } = joining.submission.requirement;
    const count =
      term?.kind === 'CLOSURE_SLAB'
        ? closureCountOf(
            await closureMonth(
              prisma,
              joining.submission.requirementId,
              person,
              fromDbDate(joining.joiningDate),
            ),
            joining.id,
          )
        : 1;
    const line = price(
      draft,
      inForce?.get(client.id) ?? null,
      today,
      heldByLater(seats, joining.id, scope),
      count,
    );
    if (!line) continue;
    lines.push({
      joiningId: joining.id,
      scope,
      receipts: byReceipts(draft),
      since: rule?.createdAt ?? null,
      line,
    });
  }
  return lines;
}

/**
 * Finds who claims each linked seat (T-2544b, D-22552): with the dropped candidate back at Joined beside the replacement
 * and nothing raised yet, the earliest joining that may earn per joining (a flat or percent rule, a flat or closure-slab
 * job term) has the seat's incentive for that side, due already or not, and the later ones none (`coveredByEarlier`). A
 * percent with no fee yet and a closure slab below its first tier claim nothing. The slabs are read too (`loadSlabSeats`), as every reader needs both.
 */
export async function claimSeats(
  prisma: PrismaService,
  revisions: Pick<FeeRevisionsService, 'applyInForce'>,
  agencyId: string,
  linked: ReadonlyMap<string, LinkedSeat>,
  today: string,
): Promise<SlabSeats> {
  const replaced = [
    ...new Set([...linked.values()].flatMap((s) => s.joiningIds.slice(0, -1))),
  ];
  const back =
    replaced.length === 0
      ? []
      : await prisma.joining.findMany({
          where: { AND: [{ id: { in: replaced } }, JOINED_JOINING] },
          select: { id: true },
        });
  if (back.length === 0) return loadSlabSeats(prisma, linked);
  // Asked before the slabs: whom a slab row counted depends on who claimed the seat when it was raised (T-2544c).
  const lines = await linesOf(prisma, revisions, agencyId, today, {
    joiningIds: back.map(({ id }) => id),
    reads: () => true,
    seatsOf: (ids) => loadLinkedSeats(prisma, ids),
    claiming: true,
  });
  const claims = {
    RECRUITER: new Map<string, (Date | null)[]>(),
    TL: new Map<string, (Date | null)[]>(),
  };
  for (const { joiningId, scope, line, since } of lines) {
    if (line.state !== 'EXPECTED') continue;
    const known = claims[scope].get(joiningId) ?? [];
    claims[scope].set(joiningId, [...known, since]);
  }
  const claimed = new Map(await loadSlabSeats(prisma, linked, claims));
  for (const [id, seat] of claimed) {
    // A slab that counted another joining has the seat already.
    const first = (side: RuleRow['roleScope']) =>
      seat.joiningIds.find(
        (each) =>
          claims[side].has(each) &&
          (seat.slab[side] === null || seat.slab[side] === each),
      ) ?? null;
    claimed.set(id, {
      ...seat,
      claim: { RECRUITER: first('RECRUITER'), TL: first('TL') },
    });
  }
  return claimed;
}

/**
 * Whether the rows a person already has under a source leave nothing to expect: any row for a per-joining price; for a
 * receipts basis only a row that covers the whole joining, since each receipt adds its own.
 */
function blocks(rows: readonly HeldRow[], receipts: boolean): boolean {
  return receipts ? rows.some((r) => r.receiptOn === null) : rows.length > 0;
}

/** Job terms, and replacements, read for the Expected list's `where`; past it a page is still priced right, only `total` may count a row too many. */
export const EXPECTED_READ_MAX = 2_000;

/** A job term for a person whose expected incentives the caller reads. */
export type ExpectedTermPair = {
  requirementId: string;
  userId: string;
  kind: string;
  role: Role;
};

/**
 * The joinings of the agency's filled seats as `expectedJoiningsWhere` reads them (T-2544), as ids: a `where` cannot walk
 * a chain of replacements.
 */
export type ExpectedSeats = {
  /** Every joining of a filled seat: its receipts follow the seat, not the joining. */
  linked: readonly string[];
  /** Per side, those with no per-joining incentive to come: replaced, or after one whose incentive stands or that a slab counted. */
  settled: Readonly<Record<RuleRow['roleScope'], readonly string[]>>;
  /** Per side, the one of each seat the client's receipts pay while the seat's invoice is owed (or not raised yet). */
  receipts: Readonly<Record<RuleRow['roleScope'], readonly string[]>>;
};

/** The people whose incentives the caller reads, as `incentiveScope` limits them. */
function readablePeople(caller: Caller): Prisma.UserWhereInput {
  return isOwner(caller.role) ? inAgency(caller) : peopleScope(caller);
}

/** The person a scope pays on a submission (`recipientOf`), as an owner filter. */
function payee(
  scope: RuleRow['roleScope'],
  person: Prisma.UserWhereInput,
): Prisma.JoiningWhereInput {
  return {
    submission: {
      owner:
        scope === 'RECRUITER'
          ? { AND: [{ role: 'RECRUITER', archivedAt: null }, person] }
          : {
              role: 'RECRUITER',
              reportsTo: { AND: [{ role: 'TL', archivedAt: null }, person] },
            },
    },
  };
}

/** The people a rule's creator covers (`creatorCovers`), as filters (none = everyone); null for a creator who covers nobody. */
function coveredPeople(rule: RuleRow): Prisma.UserWhereInput[] | null {
  const { createdBy: creator } = rule;
  if (creator.archivedAt !== null) return null;
  if (creator.role === 'BOSS') return [];
  if (creator.role !== 'MANAGER') return null;
  return [
    rule.roleScope === 'TL'
      ? { reportsToId: creator.id }
      : {
          OR: [
            { reportsToId: creator.id },
            { reportsTo: { reportsToId: creator.id } },
          ],
        },
  ];
}

/** The client still has money to pay on the placement, or it is not invoiced yet: what a receipts basis waits for. */
function clientStillOwes(
  fields: Prisma.InvoiceFieldRefs,
): Prisma.JoiningWhereInput {
  const settled = {
    archivedAt: null,
    invoice: {
      status: 'ISSUED',
      OR: [
        { settledPaise: { gte: fields.totalPaise } },
        { offsetPaise: { gte: fields.totalPaise } },
      ],
    },
  } satisfies Prisma.InvoiceLineWhereInput;
  return {
    invoiceLines: { none: settled },
    submission: { invoiceLines: { none: settled } },
  };
}

/** No row that `blocks` an expected one among `rows`. */
function notRaised(
  rows: Prisma.IncentiveWhereInput,
  receipts: boolean,
): Prisma.JoiningWhereInput {
  return {
    incentives: {
      none: {
        ...rows,
        status: { not: 'LAPSED' },
        ...(receipts ? { receiptOn: null } : {}),
      },
    },
  };
}

/**
 * The joinings with an expected incentive for someone the caller reads (T-2514), so the list's `total` and pages count
 * only them: `expectedIncentivesOf`'s own rules as a `where`. For each side (the Recruiter, their Team Lead) either the
 * job holds a flat or percent term for that person, or it holds no term and a live rule covers them. Change the two together.
 * Every relation filter is a join of its own in the SQL, so what the rules share is written once and `seats` and
 * `terms` come in as ids: with a join per rule Postgres guessed millions of rows and compiled for seconds.
 */
export function expectedJoiningsWhere(
  caller: Caller,
  rules: readonly RuleRow[],
  terms: readonly ExpectedTermPair[],
  seats: ExpectedSeats,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
): Prisma.JoiningWhereInput {
  const earliest = toDbDate(lookbackStart(monthStartOf(today)));
  const without = (ids: readonly string[]): Prisma.JoiningWhereInput[] =>
    ids.length === 0 ? [] : [{ id: { notIn: [...ids] } }];
  const only = (ids: readonly string[]): Prisma.JoiningWhereInput[] =>
    ids.length === 0 ? [] : [{ id: { in: [...ids] } }];
  /** Whose receipts are still to come: a joining on its own, owed its fee; of a filled seat its earner (by id). */
  const onReceiptsStill = (
    scope: RuleRow['roleScope'],
  ): Prisma.JoiningWhereInput => ({
    OR: [
      {
        AND: [
          ...without(seats.linked),
          BILLABLE_JOINING,
          clientStillOwes(fields),
        ],
      },
      ...only(seats.receipts[scope]),
    ],
  });
  const branches = INCENTIVE_SIDES.flatMap(
    (scope): Prisma.JoiningWhereInput[] => {
      const pairs = terms.filter((t) => t.role === scope);
      /** Per person, their joinings on the jobs that hold a term of these kinds for them. */
      const ofTerms = (kinds?: string) => {
        const jobs = new Map<string, string[]>();
        for (const t of pairs) {
          if (kinds !== undefined && kinds !== t.kind) continue;
          jobs.set(t.userId, [...(jobs.get(t.userId) ?? []), t.requirementId]);
        }
        return [...jobs].map(([userId, requirementIds]) => ({
          userId,
          submission: {
            requirementId: { in: requirementIds },
            ...(scope === 'RECRUITER'
              ? { ownerId: userId }
              : { owner: { reportsToId: userId } }),
          } satisfies Prisma.SubmissionWhereInput,
        }));
      };
      const byTerm = (receipts: boolean): Prisma.JoiningWhereInput[] =>
        ofTerms(receipts ? 'PERCENT_OF_REVENUE' : 'FLAT_PER_JOINING').map(
          ({ userId, submission }) => ({
            AND: [{ submission }, notRaised({ recipientId: userId }, receipts)],
          }),
        );
      const byRule = (receipts: boolean): Prisma.JoiningWhereInput[] =>
        rules.flatMap((rule) => {
          if (rule.roleScope !== scope || onReceipts(rule) !== receipts)
            return [];
          const people = coveredPeople(rule);
          if (!people) return [];
          return [
            {
              AND: [
                { joiningDate: { gte: rule.activeFrom } },
                ...(rule.clientId
                  ? [
                      {
                        submission: {
                          requirement: { clientId: rule.clientId },
                        },
                      },
                    ]
                  : []),
                ...people.map((person) => payee(scope, person)),
                notRaised({ ruleId: rule.id }, receipts),
              ],
            },
          ];
        });
      /** Those paid per joining, and those paid on the client's money while some is still to come. */
      const either = (
        of: (receipts: boolean) => Prisma.JoiningWhereInput[],
      ): Prisma.JoiningWhereInput[] => {
        const perJoining = of(false);
        const onMoney = of(true);
        return [
          ...(perJoining.length > 0
            ? [{ AND: [...without(seats.settled[scope]), { OR: perJoining }] }]
            : []),
          ...(onMoney.length > 0
            ? [{ AND: [onReceiptsStill(scope), { OR: onMoney }] }]
            : []),
        ];
      };
      const termed = ofTerms().map((t) => ({ submission: t.submission }));
      const priced = [
        {
          shared: [{ joiningDate: { gte: earliest } }],
          any: either(byTerm),
        },
        {
          shared: termed.length > 0 ? [{ NOT: { OR: termed } }] : [],
          any: either(byRule),
        },
      ].filter((side) => side.any.length > 0);
      return priced.length === 0
        ? []
        : [
            {
              AND: [
                payee(scope, readablePeople(caller)),
                {
                  OR: priced.map(({ shared, any }) => ({
                    AND: [...shared, { OR: any }],
                  })),
                },
              ],
            },
          ];
    },
  );
  return branches.length === 0
    ? { id: { in: [] } }
    : {
        AND: [
          { joiningDate: { lte: toDbDate(today) } },
          { submission: { requirement: { client: inAgency(caller) } } },
          // Joined, or dropped with an incentive still to raise; a replaced joining only as the earner of its seat (T-2544).
          {
            OR: [
              PER_JOINING_RAISABLE,
              ...only([
                ...new Set([...seats.receipts.RECRUITER, ...seats.receipts.TL]),
              ]),
            ],
          },
          { OR: branches },
        ],
      };
}

/** Reads the rules, job terms and filled seats `expectedJoiningsWhere` needs for this caller, and builds it. */
export async function loadExpectedJoiningsWhere(
  prisma: PrismaService,
  revisions: Pick<FeeRevisionsService, 'applyInForce'>,
  caller: Caller,
  now: Date,
): Promise<Prisma.JoiningWhereInput> {
  const today = indiaDay(now);
  const [rules, terms, seats] = await Promise.all([
    liveRules(prisma, caller.agencyId, today),
    prisma.requirementPayoutTerm.findMany({
      where: {
        user: {
          AND: [
            readablePeople(caller),
            { role: { in: [...INCENTIVE_SIDES] }, archivedAt: null },
          ],
        },
        requirement: {
          client: inAgency(caller),
          submissions: {
            some: {
              AND: [LIVE_SUBMISSION, { stage: { in: ['JOINED', 'DROPPED'] } }],
            },
          },
        },
      },
      select: {
        requirementId: true,
        userId: true,
        kind: true,
        user: { select: { role: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: EXPECTED_READ_MAX,
    }),
    loadExpectedSeats(prisma, revisions, caller, today),
  ]);
  return expectedJoiningsWhere(
    caller,
    rules,
    terms.flatMap(({ requirementId, userId, kind, user }) =>
      userId && user ? [{ requirementId, userId, kind, role: user.role }] : [],
    ),
    seats,
    today,
    prisma.invoice.fields,
  );
}

/** Sorts the joinings of the agency's filled seats by what is still to come on them, as `expectedIncentivesOf` does. */
async function loadExpectedSeats(
  prisma: PrismaService,
  revisions: Pick<FeeRevisionsService, 'applyInForce'>,
  caller: Caller,
  today: string,
): Promise<ExpectedSeats> {
  const cases = await prisma.replacementCase.findMany({
    where: {
      status: 'FULFILLED',
      originalJoining: {
        submission: {
          AND: [LIVE_SUBMISSION, { requirement: { client: inAgency(caller) } }],
        },
      },
    },
    select: {
      originalJoiningId: true,
      replacementJoiningId: true,
      originalJoining: {
        select: { submission: { select: { stage: true } } },
      },
    },
    orderBy: { updatedAt: 'desc' },
    take: EXPECTED_READ_MAX,
  });
  const replaced = new Set(
    cases.flatMap((c) =>
      c.originalJoining.submission.stage === 'JOINED'
        ? []
        : [c.originalJoiningId],
    ),
  );
  const linked = [
    ...new Set(
      cases.flatMap((c) => [
        c.originalJoiningId,
        ...(c.replacementJoiningId ? [c.replacementJoiningId] : []),
      ]),
    ),
  ];
  const { agencyId } = caller;
  const claim: SettleSeats = (each) =>
    claimSeats(prisma, revisions, agencyId, each, today);
  const seats = await loadReceiptSeats(prisma, linked, claim);
  // Back at Joined while a later one has an incentive: only the price says whether anything is left (T-2544b).
  const besideLater = linked.filter(
    (id) =>
      !replaced.has(id) &&
      INCENTIVE_SIDES.some((side) => heldByLater(seats, id, side) > 0),
  );
  const rest = await linesOf(prisma, revisions, agencyId, today, {
    joiningIds: besideLater,
    reads: () => true,
    seatsOf: () => Promise.resolve(seats),
  });
  const nothingLeft = (id: string, side: RuleRow['roleScope']) =>
    heldByLater(seats, id, side) > 0 &&
    !rest.some(
      (line) => line.joiningId === id && line.scope === side && !line.receipts,
    );
  const settled = (side: RuleRow['roleScope']) =>
    linked.filter(
      (id) =>
        replaced.has(id) ||
        coveredByEarlier(seats, id, side) ||
        nothingLeft(id, side),
    );
  const receipts = (side: RuleRow['roleScope']) =>
    linked.filter((id) => {
      const seat = seats.get(id)?.receipts[side];
      return seat?.earner === id && !seatPaid(seat);
    });
  return {
    linked,
    settled: { RECRUITER: settled('RECRUITER'), TL: settled('TL') },
    receipts: { RECRUITER: receipts('RECRUITER'), TL: receipts('TL') },
  };
}

/** Whether nothing more will be received on the seat's invoice; a seat not invoiced yet is still to come. */
function seatPaid({ line }: SeatReceipts): boolean {
  return (
    line !== undefined && line.invoice.settledPaise >= line.invoice.totalPaise
  );
}
