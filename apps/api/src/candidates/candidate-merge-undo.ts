import {
  CANDIDATE_MERGE_KIND_LABEL,
  CANDIDATE_MERGE_KINDS,
  type CandidateMergeKind,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { MovedIds } from './candidate-merge.js';

type Db = Prisma.TransactionClient;
type Found = { id: string; candidateId: string | null; updatedAt?: Date };

/**
 * How each kind of row a merge moves is read and pointed back (T-996, D-411). `find` returns the row's owner and, where
 * the table has one, its `updatedAt`; `repoint` is the same guarded `updateMany` the merge ran, in the other direction,
 * and where the table has an `updatedAt` it also matches only rows not written after `settledAt`, so an edit that lands
 * between the check and the update is a count mismatch (409), not a silent re-point.
 * A new table with a `candidateId` is added here as well as to `planMerge`.
 */
const TABLES: Record<
  CandidateMergeKind,
  {
    find: (db: Db, ids: string[]) => Promise<Found[]>;
    repoint: (
      db: Db,
      ids: string[],
      from: string,
      to: string,
      settledAt: Date,
    ) => Promise<{ count: number }>;
  }
> = {
  submissions: {
    find: (db, ids) =>
      db.submission.findMany({
        where: { id: { in: ids } },
        select: { id: true, candidateId: true, updatedAt: true },
      }),
    repoint: (db, ids, from, to, settledAt) =>
      db.submission.updateMany({
        where: {
          id: { in: ids },
          candidateId: from,
          updatedAt: { lte: settledAt },
        },
        data: { candidateId: to },
      }),
  },
  notes: {
    find: (db, ids) =>
      db.candidateNote.findMany({
        where: { id: { in: ids } },
        select: { id: true, candidateId: true, updatedAt: true },
      }),
    repoint: (db, ids, from, to, settledAt) =>
      db.candidateNote.updateMany({
        where: {
          id: { in: ids },
          candidateId: from,
          updatedAt: { lte: settledAt },
        },
        data: { candidateId: to },
      }),
  },
  contacts: {
    // Contacts have no `updatedAt`: they are written once, so only their owner can show a change.
    find: (db, ids) =>
      db.candidateContact.findMany({
        where: { id: { in: ids } },
        select: { id: true, candidateId: true },
      }),
    repoint: (db, ids, from, to) =>
      db.candidateContact.updateMany({
        where: { id: { in: ids }, candidateId: from },
        data: { candidateId: to },
      }),
  },
  consentEvents: {
    find: (db, ids) =>
      db.candidateConsentEvent.findMany({
        where: { id: { in: ids } },
        select: { id: true, candidateId: true, updatedAt: true },
      }),
    repoint: (db, ids, from, to, settledAt) =>
      db.candidateConsentEvent.updateMany({
        where: {
          id: { in: ids },
          candidateId: from,
          updatedAt: { lte: settledAt },
        },
        data: { candidateId: to },
      }),
  },
  privacyRequests: {
    find: (db, ids) =>
      db.candidatePrivacyRequest.findMany({
        where: { id: { in: ids } },
        select: { id: true, candidateId: true, updatedAt: true },
      }),
    repoint: (db, ids, from, to, settledAt) =>
      db.candidatePrivacyRequest.updateMany({
        where: {
          id: { in: ids },
          candidateId: from,
          updatedAt: { lte: settledAt },
        },
        data: { candidateId: to },
      }),
  },
  tasks: {
    find: (db, ids) =>
      db.task.findMany({
        where: { id: { in: ids } },
        select: { id: true, candidateId: true, updatedAt: true },
      }),
    repoint: (db, ids, from, to, settledAt) =>
      db.task.updateMany({
        where: {
          id: { in: ids },
          candidateId: from,
          updatedAt: { lte: settledAt },
        },
        data: { candidateId: to },
      }),
  },
  vendorTickets: {
    find: (db, ids) =>
      db.vendorTicket.findMany({
        where: { id: { in: ids } },
        select: { id: true, candidateId: true, updatedAt: true },
      }),
    repoint: (db, ids, from, to, settledAt) =>
      db.vendorTicket.updateMany({
        where: {
          id: { in: ids },
          candidateId: from,
          updatedAt: { lte: settledAt },
        },
        data: { candidateId: to },
      }),
  },
  leads: {
    find: (db, ids) =>
      db.lead.findMany({
        where: { id: { in: ids } },
        select: { id: true, candidateId: true, updatedAt: true },
      }),
    repoint: (db, ids, from, to, settledAt) =>
      db.lead.updateMany({
        where: {
          id: { in: ids },
          candidateId: from,
          updatedAt: { lte: settledAt },
        },
        data: { candidateId: to },
      }),
  },
  jobApplications: {
    // Applications have no `updatedAt` (T-2096): only their candidate shows whether the merge's move still stands.
    find: (db, ids) =>
      db.jobApplication.findMany({
        where: { id: { in: ids } },
        select: { id: true, candidateId: true },
      }),
    repoint: (db, ids, from, to) =>
      db.jobApplication.updateMany({
        where: { id: { in: ids }, candidateId: from },
        data: { candidateId: to },
      }),
  },
};

/**
 * A sentence for the first kind of moved row that is gone, no longer on the survivor or was written after the merge
 * settled (`updatedAt` later than `settledAt`); null when every moved row is as the merge left it.
 */
export async function movedRowChange(
  db: Db,
  moved: MovedIds,
  survivorId: string,
  settledAt: Date,
): Promise<string | null> {
  for (const kind of CANDIDATE_MERGE_KINDS) {
    const ids = moved[kind];
    if (ids.length === 0) continue;
    const rows = await TABLES[kind].find(db, ids);
    const intact =
      rows.length === ids.length &&
      rows.every(
        (r) =>
          r.candidateId === survivorId &&
          (r.updatedAt === undefined || r.updatedAt <= settledAt),
      );
    if (!intact)
      return `${CANDIDATE_MERGE_KIND_LABEL[kind]} moved by the merge changed afterwards.`;
  }
  return null;
}

/** Points every moved row back at the duplicate. False when any update touched fewer rows than the merge moved. */
export async function repointMovedRows(
  db: Db,
  moved: MovedIds,
  survivorId: string,
  loserId: string,
  settledAt: Date,
): Promise<boolean> {
  for (const kind of CANDIDATE_MERGE_KINDS) {
    const ids = moved[kind];
    if (ids.length === 0) continue;
    const { count } = await TABLES[kind].repoint(
      db,
      ids,
      survivorId,
      loserId,
      settledAt,
    );
    if (count !== ids.length) return false;
  }
  return true;
}
