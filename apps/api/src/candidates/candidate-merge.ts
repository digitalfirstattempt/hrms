import type { CandidateMergeKind } from '@fa/shared';
import {
  adoptedCustomValues,
  type CustomValues,
} from '../custom-fields/custom-fields.js';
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
  jobApplications: [],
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

const asObject = (value: Prisma.JsonValue): Prisma.JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

export function countsOf(moved: Prisma.JsonValue): MergeCounts {
  const source = asObject(moved);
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
    jobApplications: count('jobApplications'),
  };
}

/** Keys of the custom field values the merge adopted, from the `customFields` key of `moved` (absent before T-845). */
export function adoptedCustomKeysOf(moved: Prisma.JsonValue): string[] {
  const adopted = asObject(moved)['customFields'];
  return adopted && typeof adopted === 'object' && !Array.isArray(adopted)
    ? Object.keys(adopted)
    : [];
}

/** How many custom field values the merge adopted (absent on merges before T-845). */
export function adoptedCustomFieldsOf(moved: Prisma.JsonValue): number {
  return adoptedCustomKeysOf(moved).length;
}

/**
 * What a merge leaves in `moved.undo` so it can be reversed (T-996, D-411). `settledAt` is taken after every write of
 * the merge: a record or moved row whose `updatedAt` is later was changed afterwards. `survivorBefore` holds the
 * survivor's vendor columns as they were, written only when the merge adopted the duplicate's vendor.
 */
export type MergeUndoRecord = {
  settledAt: string;
  survivorBefore: {
    vendorConsentAt: string | null;
    vendorRemark: string | null;
    submittedByVendorUserId: string | null;
  } | null;
};

export type MergeUndoPlan = {
  settledAt: Date;
  survivorBefore: {
    vendorConsentAt: Date | null;
    vendorRemark: string | null;
    submittedByVendorUserId: string | null;
  } | null;
};

const textOrNull = (value: Prisma.JsonValue | undefined): string | null =>
  typeof value === 'string' ? value : null;

/**
 * Reads `moved.undo`. Null for a merge made before T-996 (no `undo` key) or one whose record does not read back: such a
 * merge cannot prove what changed since, so it is never undone.
 */
export function undoPlanOf(moved: Prisma.JsonValue): MergeUndoPlan | null {
  const undo = asObject(moved)['undo'];
  if (!undo || typeof undo !== 'object' || Array.isArray(undo)) return null;
  const settledAt = new Date(textOrNull(undo['settledAt']) ?? '');
  if (Number.isNaN(settledAt.getTime())) return null;
  const before = undo['survivorBefore'];
  if (before === null) return { settledAt, survivorBefore: null };
  // A missing `survivorBefore` key is not "nothing adopted": the erasure strips it (D-412), so it reads as no plan.
  if (!before || typeof before !== 'object' || Array.isArray(before))
    return null;
  // All three keys the merge writes must be there (a value may be null).
  if (
    !('vendorConsentAt' in before) ||
    !('vendorRemark' in before) ||
    !('submittedByVendorUserId' in before)
  )
    return null;
  const consent = textOrNull(before['vendorConsentAt']);
  const consentAt = consent === null ? null : new Date(consent);
  if (consentAt && Number.isNaN(consentAt.getTime())) return null;
  return {
    settledAt,
    survivorBefore: {
      vendorConsentAt: consentAt,
      vendorRemark: textOrNull(before['vendorRemark']),
      submittedByVendorUserId: textOrNull(before['submittedByVendorUserId']),
    },
  };
}

/** The ids a merge moved, by kind. Anything that is not a list of text ids reads as none. */
export function movedIdsOf(moved: Prisma.JsonValue): MovedIds {
  const source = asObject(moved);
  const read = (kind: CandidateMergeKind): string[] => {
    const value = source[kind];
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === 'string')
      : [];
  };
  return {
    submissions: read('submissions'),
    notes: read('notes'),
    contacts: read('contacts'),
    consentEvents: read('consentEvents'),
    privacyRequests: read('privacyRequests'),
    tasks: read('tasks'),
    vendorTickets: read('vendorTickets'),
    leads: read('leads'),
    jobApplications: read('jobApplications'),
  };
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
  hidden: ReadonlySet<string> = new Set(),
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
    applications,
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
    // Public job forms converted into the duplicate (T-1712); a person may have applied to many jobs, so all move.
    db.jobApplication.findMany({
      where: { candidateId: loserId },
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
    jobApplications: ids(applications),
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
    customFields: Object.fromEntries(
      Object.entries(
        adoptedCustomValues(survivor.customFields, loser.customFields),
      ).filter(([id]) => !hidden.has(id)),
    ),
    blockers,
  };
}
