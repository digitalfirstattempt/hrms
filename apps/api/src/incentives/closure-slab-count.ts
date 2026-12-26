import type { Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { sideOfRole, STANDING_INCENTIVE } from './incentive-sync.js';
import {
  linkedSlabJoiningsWhere,
  type SeatCount,
  slabJoiningsWhere,
} from './incentive-term.js';
import {
  coveredByEarlier,
  heldByLater,
  loadLinkedSeats,
} from './seat-earner.js';
import { loadSlabSeats, type SettleSeats } from './slab-seat.js';

/** Joinings of filled seats read for one person, job and month: far more than one person places on a job in a month. */
const LINKED_MAX = 2000;

/** The joinings a closure-slab term counts for one person, job and month, and those of a seat it leaves out. */
export type ClosureMonth = { count: number; left: ReadonlySet<string> };

/**
 * Counts a closure-slab term's month with each seat once (T-2544a, D-22550), so the tier is that of the joinings the
 * term pays: one whose seat another joining has the incentive of is left out, and a replaced one with a term row that
 * stands is kept while the seat is filled. `settle` (`claimSeats`) also leaves out who waits for an earlier one back at Joined (T-2544b).
 */
export async function closureMonth(
  prisma: PrismaService,
  requirementId: string,
  person: { id: string; role: Role },
  joiningDay: string,
  settle: SettleSeats = (seats) => loadSlabSeats(prisma, seats),
): Promise<ClosureMonth> {
  const joinings = await prisma.joining.findMany({
    where: linkedSlabJoiningsWhere(requirementId, person.id, joiningDay),
    select: {
      id: true,
      incentives: {
        where: {
          ruleId: null,
          receiptOn: null,
          recipientId: person.id,
          ...STANDING_INCENTIVE,
        },
        select: { id: true },
        take: 1,
      },
    },
    orderBy: { id: 'asc' },
    take: LINKED_MAX,
  });
  const seats = await settle(
    await loadLinkedSeats(
      prisma,
      joinings.map((j) => j.id),
    ),
  );
  const side = sideOfRole(person.role);
  const kept: string[] = [];
  const left: string[] = [];
  for (const { id, incentives } of joinings) {
    const paid = seats.get(id)?.standing[side].has(id) ?? false;
    if (
      coveredByEarlier(seats, id, side) ||
      (!paid && heldByLater(seats, id, side) > 0)
    ) {
      left.push(id);
    } else if (seats.get(id)?.filled && incentives.length > 0) {
      kept.push(id);
    }
  }
  const seatCount: SeatCount = { kept, left };
  const count = await prisma.joining.count({
    where: slabJoiningsWhere(requirementId, person.id, joiningDay, seatCount),
  });
  return { count, left: new Set(left) };
}

/** The count one joining of the month is priced at: it counts itself, also when what it earns is only the seat's rest. */
export function closureCountOf(month: ClosureMonth, joiningId: string): number {
  return month.count + (month.left.has(joiningId) ? 1 : 0);
}
