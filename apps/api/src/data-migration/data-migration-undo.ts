import type { DataMigrationEntity } from '@fa/shared';

/** Why an undo is refused: nothing was added, or it was already undone. */
export const UNDO_NOTHING_TO_UNDO =
  'This import added no records that are still linked, so there is nothing to undo.';
export const UNDO_ALREADY_UNDONE = 'This import was already undone.';
export const UNDO_STILL_RUNNING =
  'The import is still running, so it cannot be undone yet.';

/** The table each kind of record lives in; fixed literals, so they are safe in raw SQL. */
export const UNDO_TABLE: Record<DataMigrationEntity, string> = {
  CLIENT: 'clients',
  REQUIREMENT: 'requirements',
  CANDIDATE: 'candidates',
};

const NOUN: Record<DataMigrationEntity, string> = {
  CLIENT: 'client',
  REQUIREMENT: 'job',
  CANDIDATE: 'candidate',
};

/** A record the import created, as read under the undo's row locks. */
export type UndoRecord = {
  id: string;
  /** How the sentence names it: the name, the title or the code. */
  label: string;
  archivedAt: Date | null;
  updatedAt: Date;
  /** What still hangs off it that the undo would strand ("has a job that is still open"), or null. */
  inUse: string | null;
};

/** A link of the run: the old system's id, the record it became and when the import last wrote that record. */
export type UndoLink = {
  externalId: string;
  recordId: string;
  settledAt: Date;
};

/**
 * The first record, in the order the import created them, that makes an undo wrong (D-501): gone, archived since, written
 * after the import's own last write, or in use by work a person added. Returns the sentence naming it, or null when the
 * whole run can be taken back.
 */
export function firstUndoConflict(
  entity: DataMigrationEntity,
  links: UndoLink[],
  records: Map<string, UndoRecord>,
): string | null {
  for (const link of links) {
    const record = records.get(link.recordId);
    if (!record) {
      return `The ${NOUN[entity]} with old id ${link.externalId} no longer exists, so this import cannot be undone.`;
    }
    const name = `The ${NOUN[entity]} ${record.label} (old id ${link.externalId})`;
    if (record.archivedAt) {
      return `${name} was archived after the import, so it cannot be undone.`;
    }
    if (record.updatedAt.getTime() > link.settledAt.getTime()) {
      return `${name} was changed after the import, so it cannot be undone.`;
    }
    if (record.inUse) {
      return `${name} ${record.inUse}, so it cannot be undone.`;
    }
  }
  return null;
}
