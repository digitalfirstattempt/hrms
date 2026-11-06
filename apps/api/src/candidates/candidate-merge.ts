import type { CandidateMergeKind } from '@fa/shared';
import { adoptedCustomValues, type CustomValues } from './candidate-fields.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { MergeCounts } from './dto/candidate-merge.response.js';

/** Ids of the rows a merge re-points, by kind. This is what `candidate_merges.moved` stores. */
export type MovedIds = Record<CandidateMergeKind, string[]>;

const EMPTY: MovedIds = {
  submissions: [],
  notes: [],
  contacts: [],
  consentEvents: [],
  privacyRequests: [],
  tasks: [],
  vendorTickets: [],
  leads: [],
};

export type MergePlan = {
  survivor: { id: string; code: number; name: string };
  loser: { id: string; code: number; name: string };
  moved: MovedIds;
  /** The survivor takes the loser's vendor, consent and remark because it has no vendor of its own. */
  vendor: {
    vendorId: string;
    vendorConsentAt: Date | null;
    vendorRemark: string | null;
    submittedByVendorUserId: string | null;
  } | null;
  /** The duplicate's custom field values for fields the survivor has no value for (T-845, D-323); the survivor keeps its own. */
  customFields: CustomValues;
  blockers: string[];
};

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

export function countsOf(moved: Prisma.JsonValue): MergeCounts {
  const source =
    moved && typeof moved === 'object' && !Array.isArray(moved) ? moved : {};
  const count = (kind: CandidateMergeKind): number => {
    const value = source[kind];
    return Array.isArray(value) ? value.length : 0;
  };
  return {
    submissions: count('submissions'),
    notes: count('notes'),
    contacts: count('contacts'),
    consentEvents: count('consentEvents'),
    privacyRequests: count('privacyRequests'),
    tasks: count('tasks'),
    vendorTickets: count('vendorTickets'),
    leads: count('leads'),
  };
}

/** How many custom field values the merge adopted, from the `customFields` key of `moved` (absent on merges before T-845). */
export function adoptedCustomFieldsOf(moved: Prisma.JsonValue): number {
  const source =
    moved && typeof moved === 'object' && !Array.isArray(moved) ? moved : {};
  const adopted = source['customFields'];
  return adopted && typeof adopted === 'object' && !Array.isArray(adopted)
    ? Object.keys(adopted).length
    : 0;
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * What merging `loserId` into `survivorId` would move, and what stops it (T-841, D-291). Reads only; the merge runs it
 * again under the row locks, the preview runs it as a plain read. A blocker is a sentence the person can act on.
 * Everything linked to the duplicate moves except what would break a rule of the surviving record: a submission for a
 * job the survivor is already on (archived ones stay behind), a second live vendor ticket, a different vendor, an open
 * privacy request. A converted lead moves only when the survivor has none.
 */
export async function planMerge(
  db: Prisma.TransactionClient,
  survivorId: string,
  loserId: string,
): Promise<MergePlan> {
  const pick = {
    id: true,
    code: true,
    name: true,
    archivedAt: true,
    erasedAt: true,
  } as const;
  const [survivor, loser] = await Promise.all([
    db.candidate.findUniqueOrThrow({
      where: { id: survivorId },
      select: { ...pick, vendorId: true, customFields: true },
    }),
    db.candidate.findUniqueOrThrow({
      where: { id: loserId },
      select: {
        ...pick,
        vendorId: true,
        vendorConsentAt: true,
        vendorRemark: true,
        submittedByVendorUserId: true,
        customFields: true,
      },
    }),
  ]);
  const blockers: string[] = [];
  if (survivor.archivedAt || loser.archivedAt)
    blockers.push('An archived candidate cannot be merged. Restore it first.');
  if (survivor.erasedAt || loser.erasedAt)
    blockers.push('A candidate whose data was erased cannot be merged.');

  const [
    loserSubmissions,
    survivorJobs,
    notes,
    contacts,
    consentEvents,
    privacyRequests,
    tasks,
    tickets,
    loserLead,
    survivorLead,
  ] = await Promise.all([
    db.submission.findMany({
      where: { candidateId: loserId },
      select: { id: true, requirementId: true, archivedAt: true },
    }),
    db.submission.findMany({
      where: { candidateId: survivorId },
      select: { requirementId: true },
    }),
    db.candidateNote.findMany({
      where: { candidateId: loserId },
      select: { id: true },
    }),
    db.candidateContact.findMany({
      where: { candidateId: loserId },
      select: { id: true },
    }),
    db.candidateConsentEvent.findMany({
      where: { candidateId: loserId },
      select: { id: true },
    }),
    db.candidatePrivacyRequest.findMany({
      where: { candidateId: loserId },
      select: { id: true },
    }),
    db.task.findMany({ where: { candidateId: loserId }, select: { id: true } }),
    db.vendorTicket.findMany({
      where: { candidateId: { in: [loserId, survivorId] } },
      select: { id: true, candidateId: true, status: true },
    }),
    db.lead.findFirst({
      where: { candidateId: loserId },
      select: { id: true },
    }),
    db.lead.findFirst({
      where: { candidateId: survivorId },
      select: { id: true },
    }),
  ]);

  const taken = new Set(survivorJobs.map((s) => s.requirementId));
  const clashing = loserSubmissions.filter((s) => taken.has(s.requirementId));
  const liveClashes = clashing.filter((s) => !s.archivedAt);
  if (liveClashes.length > 0)
    blockers.push(
      `${plural(liveClashes.length, 'submission is', 'submissions are')} for a job the other record is already on. Drop or archive one of each pair first.`,
    );

  const openPrivacy = await db.candidatePrivacyRequest.count({
    where: { candidateId: { in: [loserId, survivorId] }, status: 'OPEN' },
  });
  if (openPrivacy > 0)
    blockers.push(
      'A privacy request is still open. Resolve it before the merge.',
    );

  const liveTickets = (candidateId: string) =>
    tickets.some(
      (t) =>
        t.candidateId === candidateId &&
        (t.status === 'OPEN' || t.status === 'IN_REVIEW'),
    );
  if (liveTickets(loserId) && liveTickets(survivorId))
    blockers.push('Both records have an open vendor ticket. Close one first.');

  if (
    loser.vendorId &&
    survivor.vendorId &&
    loser.vendorId !== survivor.vendorId
  )
    blockers.push('The two records belong to different vendors.');

  const moved: MovedIds = {
    ...EMPTY,
    submissions: ids(
      loserSubmissions.filter((s) => !taken.has(s.requirementId)),
    ),
    notes: ids(notes),
    contacts: ids(contacts),
    consentEvents: ids(consentEvents),
    privacyRequests: ids(privacyRequests),
    tasks: ids(tasks),
    vendorTickets: ids(tickets.filter((t) => t.candidateId === loserId)),
    leads: loserLead && !survivorLead ? [loserLead.id] : [],
  };
  return {
    survivor: { id: survivor.id, code: survivor.code, name: survivor.name },
    loser: { id: loser.id, code: loser.code, name: loser.name },
    moved,
    vendor:
      loser.vendorId && !survivor.vendorId
        ? {
            vendorId: loser.vendorId,
            vendorConsentAt: loser.vendorConsentAt,
            vendorRemark: loser.vendorRemark,
            submittedByVendorUserId: loser.submittedByVendorUserId,
          }
        : null,
    customFields: adoptedCustomValues(
      survivor.customFields,
      loser.customFields,
    ),
    blockers,
  };
}
