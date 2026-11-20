import type { Prisma } from '../generated/prisma/client.js';
import {
  createNotifications,
  type NotificationDb,
} from '../common/create-notifications.js';
import { fromDbDate, sentenceDay } from '../common/date-only.js';

type Tx = Prisma.TransactionClient;
type Person = { id: string; name: string };

/** The parts of a client-manager cover the lead moves need (T-2156, D-22156). */
export type LeadCover = {
  id: string;
  agencyId: string;
  clientId: string;
  fromUser: Person;
  toUser: Person;
  endsOn: Date;
  createdById: string;
};

/**
 * The covered person's open prospects a cover carries (T-2156, D-22156, Excel FLOW-011): live, not won or lost, not yet a
 * client, and started by no inquiry, by a source-routed inquiry (no client named) or by an inquiry about the covered
 * client. A prospect from an inquiry about another client stays: that client has its own manager and cover.
 */
export function coveredProspectWhere(
  cover: Pick<LeadCover, 'agencyId' | 'clientId'>,
  ownerId: string,
): Prisma.ClientProspectWhereInput {
  return {
    agencyId: cover.agencyId,
    ownerId,
    archivedAt: null,
    clientId: null,
    stage: { notIn: ['WON', 'LOST'] },
    OR: [
      { inquiryId: null },
      { inquiry: { clientId: null } },
      { inquiry: { clientId: cover.clientId } },
    ],
  };
}

function prospects(n: number): string {
  return n === 1 ? '1 open client prospect' : `${n} open client prospects`;
}

/**
 * The two notices of a lead move (T-2156, D-22156): `CLIENT_INQUIRY_ROUTED` (required, opens the inquiries), keyed
 * `client-cover:<id>:leads-<moment>` so a moment is told once. Nothing moved tells nobody.
 */
export function leadNoticeRows(
  cover: LeadCover,
  moment: 'started' | 'ended',
  count: number,
): Prisma.NotificationCreateManyInput[] {
  if (count === 0) return [];
  const documentKey = `client-cover:${cover.id}:leads-${moment}`;
  const base = { kind: 'CLIENT_INQUIRY_ROUTED' as const, documentKey };
  const what = prospects(count);
  if (moment === 'started') {
    const until = sentenceDay(fromDbDate(cover.endsOn));
    return [
      {
        ...base,
        userId: cover.toUser.id,
        message: `While you cover ${cover.fromUser.name}, ${what} and their inquiries are yours until ${until}.`,
      },
      {
        ...base,
        userId: cover.fromUser.id,
        message: `${cover.toUser.name} has ${what} of yours and their inquiries until ${until}.`,
      },
    ];
  }
  return [
    {
      ...base,
      userId: cover.fromUser.id,
      message: `The cover by ${cover.toUser.name} has ended: ${what} and their inquiries are back with you.`,
    },
    {
      ...base,
      userId: cover.toUser.id,
      message: `Your cover of ${cover.fromUser.name} has ended: ${what} went back to them.`,
    },
  ];
}

/**
 * Moves the covered person's open prospects (`coveredProspectWhere`) to the covering person when the cover starts, with
 * each prospect's inquiry when it was routed to the covered person, writes one `client_lead_cover_moves` row per prospect
 * and tells both people. Runs in the cover's start transaction. Returns how many prospects moved.
 */
export async function moveLeadsToCover(
  tx: Tx,
  cover: LeadCover,
): Promise<number> {
  const moved = await tx.clientProspect.updateManyAndReturn({
    where: coveredProspectWhere(cover, cover.fromUser.id),
    data: { ownerId: cover.toUser.id },
    select: { id: true, inquiryId: true },
  });
  if (moved.length === 0) return 0;
  const inquiries = await tx.clientInquiry.updateManyAndReturn({
    where: {
      id: { in: moved.flatMap((p) => (p.inquiryId ? [p.inquiryId] : [])) },
      assigneeId: cover.fromUser.id,
    },
    data: { assigneeId: cover.toUser.id },
    select: { id: true },
  });
  const withInquiry = new Set(inquiries.map((i) => i.id));
  await tx.clientLeadCoverMove.createMany({
    data: moved.map((p) => ({
      coverId: cover.id,
      prospectId: p.id,
      inquiryId:
        p.inquiryId && withInquiry.has(p.inquiryId) ? p.inquiryId : null,
      fromUserId: cover.fromUser.id,
      toUserId: cover.toUser.id,
      changedById: cover.createdById,
    })),
  });
  await notifyLeads(tx, cover, 'started', moved.length);
  return moved.length;
}

/**
 * Hands back what the cover moved when it ends (on its date or cancelled while running): each prospect (and its inquiry)
 * still with the covering person and still open (live, not won or lost, not yet a client) goes back to the covered
 * person, with a `back` move row. A prospect someone moved on, one the covering person won, lost, converted or archived
 * during the cover (the outcome is theirs), or a covered person who has left the agency, keeps it where it is. Runs in the cover's end transaction. Returns how
 * many prospects went back.
 */
export async function returnLeadsFromCover(
  tx: Tx,
  cover: LeadCover,
  fromActive: boolean,
): Promise<number> {
  if (!fromActive) return 0;
  const moves = await tx.clientLeadCoverMove.findMany({
    where: { coverId: cover.id, back: false },
    select: { prospectId: true, inquiryId: true },
  });
  if (moves.length === 0) return 0;
  const back = await tx.clientProspect.updateManyAndReturn({
    where: {
      id: { in: moves.map((m) => m.prospectId) },
      ownerId: cover.toUser.id,
      archivedAt: null,
      clientId: null,
      stage: { notIn: ['WON', 'LOST'] },
    },
    data: { ownerId: cover.fromUser.id },
    select: { id: true },
  });
  if (back.length === 0) return 0;
  const backIds = new Set(back.map((p) => p.id));
  const inquiryIds = moves.flatMap((m) =>
    m.inquiryId && backIds.has(m.prospectId) ? [m.inquiryId] : [],
  );
  const inquiries = await tx.clientInquiry.updateManyAndReturn({
    where: { id: { in: inquiryIds }, assigneeId: cover.toUser.id },
    data: { assigneeId: cover.fromUser.id },
    select: { id: true },
  });
  const inquiryBack = new Set(inquiries.map((i) => i.id));
  await tx.clientLeadCoverMove.createMany({
    data: moves
      .filter((m) => backIds.has(m.prospectId))
      .map((m) => ({
        coverId: cover.id,
        prospectId: m.prospectId,
        inquiryId:
          m.inquiryId && inquiryBack.has(m.inquiryId) ? m.inquiryId : null,
        back: true,
        fromUserId: cover.toUser.id,
        toUserId: cover.fromUser.id,
        changedById: cover.createdById,
      })),
  });
  await notifyLeads(tx, cover, 'ended', back.length);
  return back.length;
}

function notifyLeads(
  tx: NotificationDb,
  cover: LeadCover,
  moment: 'started' | 'ended',
  count: number,
): Promise<number> {
  return createNotifications(tx, leadNoticeRows(cover, moment, count), {
    skipDuplicates: true,
  });
}

/** A running cover a new inquiry routed to its covered person goes to instead (T-2156, D-22156). */
export type RoutingCover = {
  id: string;
  fromUserId: string;
  toUserId: string;
  createdById: string;
};

/**
 * The running cover of `assigneeId` a new inquiry follows: for an inquiry about a client, a cover of that client only;
 * for a source-routed one, the cover that started first. An inquiry about a covered client routes to its manager, which
 * the cover has already swapped to the covering person, so a running cover of that client *to* `assigneeId` while they
 * are its manager counts too: the inquiry stays with them and is handed back to the cover's `fromUserId` at the end. The covering person must still be active. The cover row is
 * locked `FOR UPDATE` and its status read again, so a cover ending at the same moment either hands this inquiry back
 * too or is seen as ended. Runs in the inquiry's transaction; `null` = no cover, route as usual.
 */
export async function routingCover(
  tx: Tx,
  agencyId: string,
  assigneeId: string,
  clientId: string | null,
): Promise<RoutingCover | null> {
  const away: Prisma.ClientCoverWhereInput = { fromUserId: assigneeId };
  const found = await tx.clientCover.findFirst({
    where: {
      status: 'ACTIVE',
      client: { agencyId },
      toUser: { archivedAt: null },
      ...(clientId
        ? {
            clientId,
            OR: [
              away,
              { toUserId: assigneeId, client: { managerId: assigneeId } },
            ],
          }
        : away),
    },
    orderBy: [{ startsOn: 'asc' }, { id: 'asc' }],
    select: { id: true, fromUserId: true, toUserId: true, createdById: true },
  });
  if (!found) return null;
  const [locked] = await tx.$queryRaw<{ status: string }[]>`
    SELECT "status"::text AS "status" FROM "client_covers" WHERE "id" = ${found.id} FOR UPDATE`;
  return locked?.status === 'ACTIVE' ? found : null;
}

/** The move row of a new inquiry and its prospect sent to the covering person, so the cover's end hands them back. */
export async function recordRoutedMove(
  tx: Tx,
  cover: RoutingCover,
  move: { prospectId: string; inquiryId: string },
): Promise<void> {
  await tx.clientLeadCoverMove.create({
    data: {
      coverId: cover.id,
      ...move,
      fromUserId: cover.fromUserId,
      toUserId: cover.toUserId,
      changedById: cover.createdById,
    },
  });
}
