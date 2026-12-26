import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import {
  earlierSeatJoinings,
  MAX_SEAT_LINKS,
  walkSeat,
} from '../common/seat-chain.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { IncentiveRoleScope } from '../generated/prisma/enums.js';
import { DROPPED_BILLABLE_JOINING } from '../invoices/billable-page.js';
import {
  CREDITABLE_LINE,
  credited,
  LINE_CREDIT_NOTES,
} from '../invoices/replacement-billing.js';
import { STANDING_INCENTIVE, sideOfIncentive } from './incentive-sync.js';

/**
 * One seat, one incentive per side (Recruiter, Team Lead; D-1796, T-2544, D-22544), for a page of joinings at once: who held the seat before and after
 * each of them, which of those has an incentive that stands, and who earns the client's receipts. One read per link of
 * the longest chain (at most `MAX_SEAT_LINKS`) and a fixed number after it, never one per joining. A joining nobody
 * replaced and that replaces nobody has no entry, so a page without replacements costs one read.
 */
type SeatDb = Pick<
  Prisma.TransactionClient,
  'replacementCase' | 'incentive' | 'joining'
>;

const FULFILLED = { status: 'FULFILLED' } as const;

/** A dropped joining whose seat a replacement took. */
export const REPLACED_JOINING: Prisma.JoiningWhereInput = {
  submission: LIVE_SUBMISSION,
  replacementCases: { some: FULFILLED },
};

/** A joining of a seat that was filled again: the replaced one or the replacement. */
export const LINKED_JOINING: Prisma.JoiningWhereInput = {
  OR: [REPLACED_JOINING, { replacementFor: { is: FULFILLED } }],
};

/**
 * The joinings a client receipt can still pay an incentive on (T-2544): Joined, dropped with the fee still owed
 * (`DROPPED_BILLABLE_JOINING`), or replaced, whose incentive stands for the seat. Of a filled seat only the one
 * `loadReceiptSeats` names as `earner` earns.
 */
export const RECEIPTS_JOINING: Prisma.JoiningWhereInput = {
  OR: [JOINED_JOINING, DROPPED_BILLABLE_JOINING, REPLACED_JOINING],
};

/** The placement's live invoice line with what its invoice collected and every live receipt on it (T-2155, T-2333). */
export const RECEIPT_LINE = {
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

export type ReceiptLine = Prisma.InvoiceLineGetPayload<{
  select: typeof RECEIPT_LINE.select;
}>;

/** `RECEIPT_LINE` with what says whether the client was given this placement's fee back (`credited`). */
const SEAT_LINE = {
  ...RECEIPT_LINE,
  select: {
    ...RECEIPT_LINE.select,
    id: true,
    invoice: {
      select: {
        ...RECEIPT_LINE.select.invoice.select,
        creditDebitNotes: LINE_CREDIT_NOTES,
        lines: { where: CREDITABLE_LINE, select: { id: true, feePaise: true } },
      },
    },
  },
} satisfies Prisma.Joining$invoiceLinesArgs;

type SeatLine = Prisma.InvoiceLineGetPayload<{
  select: typeof SEAT_LINE.select;
}>;

/** One incentive per joining that stands: when it was raised, and its rule's id and when that was made (null = a job term). */
export type StandingRow = {
  createdAt: Date;
  ruleId: string | null;
  ruleCreatedAt: Date | null;
};

/**
 * A seat filled more than once: its joinings from the first to the one in it now, and per side those whose incentive
 * stands.
 */
export type LinkedSeat = {
  joiningIds: readonly string[];
  standing: Readonly<Record<IncentiveRoleScope, ReadonlySet<string>>>;
  /** What those incentives pay together, by joining id. */
  standingPaise: Readonly<
    Record<IncentiveRoleScope, ReadonlyMap<string, number>>
  >;
  /**
   * Per side, the earliest joining that may still earn per joining while a later one is on the seat too (T-2544b: the
   * dropped candidate is back at Joined): the seat's incentive is its own although it is not raised yet. Set by `claimSeats`.
   */
  claim: Readonly<Record<IncentiveRoleScope, string | null>>;
  /** Per side, the joining a monthly slab that stands counted (T-2544a). Set by `loadSlabSeats`. */
  slab: Readonly<Record<IncentiveRoleScope, string | null>>;
  /** Those incentives themselves, by joining id: when each was raised and by which rule (none = a job term). */
  standingRows: Readonly<
    Record<IncentiveRoleScope, ReadonlyMap<string, readonly StandingRow[]>>
  >;
};

/** `loadLinkedSeats` alone knows only the incentives raised per joining. */
const NOBODY = { RECRUITER: null, TL: null } as const;

/** Who earns the receipts of a seat on one side, and the client invoice line they are priced on. */
export type SeatReceipts = {
  earner: string | null;
  line: ReceiptLine | undefined;
};

/** A linked seat as the receipts read it. */
export type ReceiptSeat = LinkedSeat & {
  receipts: Readonly<Record<IncentiveRoleScope, SeatReceipts>>;
};

/** Ids in one read of the links: each is bound twice, and Postgres takes 65,535 values in a query (T-2545f). */
const LINK_BATCH = 10_000;

/** The replacement links that touch one of these joinings. */
async function linksOf(
  db: Pick<SeatDb, 'replacementCase'>,
  joiningIds: readonly string[],
) {
  const links: {
    originalJoiningId: string;
    replacementJoiningId: string | null;
  }[] = [];
  for (let from = 0; from < joiningIds.length; from += LINK_BATCH) {
    const ids = joiningIds.slice(from, from + LINK_BATCH);
    links.push(
      ...(await db.replacementCase.findMany({
        where: {
          ...FULFILLED,
          OR: [
            { replacementJoiningId: { in: ids } },
            { originalJoiningId: { in: ids } },
          ],
        },
        select: { originalJoiningId: true, replacementJoiningId: true },
      })),
    );
  }
  return links;
}

/** The linked seats of these joinings, by joining id. Ids come from rows the caller already read in scope. */
export async function loadLinkedSeats(
  db: Pick<SeatDb, 'replacementCase' | 'incentive'>,
  joiningIds: readonly string[],
): Promise<Map<string, LinkedSeat>> {
  const earlierOf = new Map<string, string>();
  const laterOf = new Map<string, string>();
  const known = new Set(joiningIds);
  let frontier = [...known];
  for (let link = 0; link < MAX_SEAT_LINKS && frontier.length > 0; link += 1) {
    const cases = await linksOf(db, frontier);
    const reached = new Set<string>();
    for (const { originalJoiningId, replacementJoiningId } of cases) {
      if (!replacementJoiningId) continue;
      earlierOf.set(replacementJoiningId, originalJoiningId);
      laterOf.set(originalJoiningId, replacementJoiningId);
      for (const id of [originalJoiningId, replacementJoiningId]) {
        if (!known.has(id)) reached.add(id);
      }
    }
    for (const id of reached) known.add(id);
    frontier = [...reached];
  }
  const seats = new Map<string, LinkedSeat>();
  if (earlierOf.size === 0) return seats;
  const standing = { RECRUITER: new Set<string>(), TL: new Set<string>() };
  const standingPaise = {
    RECRUITER: new Map<string, number>(),
    TL: new Map<string, number>(),
  };
  const standingRows = {
    RECRUITER: new Map<string, StandingRow[]>(),
    TL: new Map<string, StandingRow[]>(),
  };
  const live = await db.incentive.findMany({
    where: {
      joiningId: { in: [...new Set([...earlierOf.keys(), ...laterOf.keys()])] },
      ...STANDING_INCENTIVE,
    },
    select: {
      joiningId: true,
      amountPaise: true,
      createdAt: true,
      ruleId: true,
      rule: { select: { roleScope: true, createdAt: true } },
      recipient: { select: { role: true } },
    },
  });
  for (const row of live) {
    if (!row.joiningId) continue;
    const side = sideOfIncentive(row);
    standing[side].add(row.joiningId);
    standingRows[side].set(row.joiningId, [
      ...(standingRows[side].get(row.joiningId) ?? []),
      {
        createdAt: row.createdAt,
        ruleId: row.ruleId,
        ruleCreatedAt: row.rule?.createdAt ?? null,
      },
    ]);
    const paise = standingPaise[side];
    paise.set(row.joiningId, (paise.get(row.joiningId) ?? 0) + row.amountPaise);
  }
  for (const id of new Set(joiningIds)) {
    if (!earlierOf.has(id) && !laterOf.has(id)) continue;
    seats.set(id, {
      joiningIds: await seatOrder(id, earlierOf, laterOf),
      standing,
      standingPaise,
      claim: NOBODY,
      slab: NOBODY,
      standingRows,
    });
  }
  return seats;
}

/** The seat of `id` from its first joining to its last. A cycle has no first: its smallest id goes first, for every member. */
async function seatOrder(
  id: string,
  earlierOf: ReadonlyMap<string, string>,
  laterOf: ReadonlyMap<string, string>,
): Promise<string[]> {
  const follow = (links: ReadonlyMap<string, string>) => (at: string) =>
    Promise.resolve(links.get(at) ?? null);
  const earlier = await walkSeat(id, follow(earlierOf));
  const later = await walkSeat(id, follow(laterOf));
  const first = earlier.at(-1) ?? id;
  if (!earlierOf.has(first) || !later.includes(first)) {
    return [...earlier.reverse(), id, ...later];
  }
  const cycle = [id, ...later];
  const start = cycle.indexOf([...cycle].sort()[0] as string);
  return [...cycle.slice(start), ...cycle.slice(0, start)];
}

/**
 * The joining just linked and everyone who took the seat after it, nearest first (T-2545f): C to D can be linked before A
 * to C. Without anyone who held the seat before it too, so a cycle of links settles nobody twice.
 */
export async function seatFrom(
  tx: Pick<Prisma.TransactionClient, 'replacementCase'>,
  joiningId: string,
): Promise<string[]> {
  const later = await walkSeat(joiningId, async (originalJoiningId) => {
    const link = await tx.replacementCase.findFirst({
      where: { originalJoiningId, status: 'FULFILLED' },
      select: { replacementJoiningId: true },
    });
    return link?.replacementJoiningId ?? null;
  });
  if (later.length === 0) return [joiningId];
  const earlier = new Set(await earlierSeatJoinings(tx, joiningId));
  return [joiningId, ...later.filter((id) => !earlier.has(id))];
}

/**
 * Whether an earlier joining of the seat has an incentive that stands (open or paid, under any rule or term) for this
 * side, a monthly slab that counted it (T-2544a), or will have one (`claim`, T-2544b), so this one earns that side none (T-1747, T-2544). The whole chain, where
 * `coveredByOriginal` sees one link.
 */
export function coveredByEarlier(
  seats: ReadonlyMap<string, LinkedSeat>,
  joiningId: string,
  side: IncentiveRoleScope,
): boolean {
  const seat = seats.get(joiningId);
  return (
    seat !== undefined &&
    seat.joiningIds
      .slice(0, seat.joiningIds.indexOf(joiningId))
      .some(
        (id) =>
          seat.standing[side].has(id) ||
          seat.slab[side] === id ||
          seat.claim[side] === id,
      )
  );
}

/**
 * What later joinings of the seat already have for this side, open or paid (T-2544b): the dropped candidate is back at
 * Joined with no incentive of its own while its replacement has one, so it is raised only what that leaves of its price.
 * A monthly slab that counted a later one leaves nothing.
 */
export function heldByLater(
  seats: ReadonlyMap<string, LinkedSeat>,
  joiningId: string,
  side: IncentiveRoleScope,
): number {
  const seat = seats.get(joiningId);
  if (!seat) return 0;
  const later = seat.joiningIds.slice(seat.joiningIds.indexOf(joiningId) + 1);
  const holder = seat.slab[side];
  if (holder !== null && later.includes(holder)) return Infinity;
  return later.reduce(
    (sum, id) => sum + (seat.standingPaise[side].get(id) ?? 0),
    0,
  );
}

/**
 * Who earns the client's receipts on each linked seat, per side (T-2544, D-22544): the earliest joining whose incentive stands,
 * its own or in a monthly slab (`slab`: a receipts rule beside the slab pays it, one set later pays nobody), else the one who will have it (`claim`), else the one in the seat now; nobody while the one in the seat now is neither Joined nor owed its fee. So exactly one
 * joining earns a receipt for a side, whichever joining the client was billed on.
 */
export async function loadReceiptSeats(
  db: SeatDb,
  joiningIds: readonly string[],
  settle?: (
    seats: ReadonlyMap<string, LinkedSeat>,
  ) => Promise<ReadonlyMap<string, LinkedSeat>>,
): Promise<Map<string, ReceiptSeat>> {
  const raised = await loadLinkedSeats(db, joiningIds);
  const linked = settle ? await settle(raised) : raised;
  const seats = new Map<string, ReceiptSeat>();
  if (linked.size === 0) return seats;
  const members = [...linked.values()].flatMap((seat) => seat.joiningIds);
  const last = [...linked.values()].map((seat) => seat.joiningIds.at(-1));
  const [owed, joinings] = await Promise.all([
    db.joining.findMany({
      where: {
        AND: [
          { id: { in: [...new Set(last)].flatMap((id) => id ?? []) } },
          { OR: [JOINED_JOINING, DROPPED_BILLABLE_JOINING] },
        ],
      },
      select: { id: true },
    }),
    db.joining.findMany({
      where: { id: { in: [...new Set(members)] } },
      select: {
        id: true,
        invoiceLines: SEAT_LINE,
        submission: { select: { invoiceLines: SEAT_LINE } },
      },
    }),
  ]);
  const filled = new Set(owed.map(({ id }) => id));
  const lineOf = new Map(
    joinings.map((j) => [
      j.id,
      j.invoiceLines[0] ?? j.submission.invoiceLines[0],
    ]),
  );
  for (const [id, seat] of linked) {
    const now = seat.joiningIds.at(-1) ?? id;
    const receiptsOf = (side: IncentiveRoleScope): SeatReceipts => {
      if (!filled.has(now)) return { earner: null, line: undefined };
      const earner =
        seat.joiningIds.find(
          (each) => seat.standing[side].has(each) || seat.slab[side] === each,
        ) ??
        seat.claim[side] ??
        now;
      return { earner, line: seatReceiptLine(seat, earner, lineOf) };
    };
    seats.set(id, {
      ...seat,
      receipts: { RECRUITER: receiptsOf('RECRUITER'), TL: receiptsOf('TL') },
    });
  }
  return seats;
}

/**
 * The earner's own line, or the latest other line of the seat when it was never billed or was credited. Credited is asked
 * of the line, not of the invoice's balance: a note on a part-paid invoice only offsets what was still owed, and an
 * invoice can carry other candidates.
 */
function seatReceiptLine(
  seat: LinkedSeat,
  earner: string,
  lineOf: ReadonlyMap<string, SeatLine | undefined>,
): ReceiptLine | undefined {
  return [earner, ...[...seat.joiningIds].reverse()]
    .map((id) => lineOf.get(id))
    .find(
      (line) =>
        line &&
        line.invoice.offsetPaise < line.invoice.totalPaise &&
        !credited(line),
    );
}

/** The joinings of every linked seat with a line on one of these invoices: a receipt can pay another joining of the seat. */
export async function linkedJoiningsOnInvoices(
  db: Pick<SeatDb, 'replacementCase' | 'incentive'>,
  invoiceIds: readonly string[],
): Promise<string[]> {
  const line = { archivedAt: null, invoiceId: { in: [...invoiceIds] } };
  const billed: Prisma.JoiningWhereInput = {
    OR: [
      { invoiceLines: { some: line } },
      { submission: { invoiceLines: { some: line } } },
    ],
  };
  const cases = await db.replacementCase.findMany({
    where: {
      ...FULFILLED,
      OR: [{ originalJoining: billed }, { replacementJoining: billed }],
    },
    select: { originalJoiningId: true },
  });
  const seats = await loadLinkedSeats(
    db,
    cases.map((c) => c.originalJoiningId),
  );
  return [...new Set([...seats.values()].flatMap((seat) => seat.joiningIds))];
}
