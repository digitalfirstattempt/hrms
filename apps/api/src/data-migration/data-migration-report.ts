import type { MigrationRowResponse } from './dto/data-migration.response.js';
import { DATA_MIGRATION_OUTCOME_LABEL } from '@fa/shared';
import { indiaDay } from '../common/date-only.js';
import { csvField } from '../reports/report-csv.js';

/** One stored outcome; a run saved before T-1029 has no `person`. */
export type StoredOutcome = Omit<MigrationRowResponse, 'person'> & {
  person?: string;
};

/** Lets Excel read UTF-8 names correctly. */
const BOM = '﻿';

/**
 * The reconciliation report of one import (T-870, D-343): every source row with its id in the old system, what became
 * of it and why, then the file's own columns for a failed row so it can be fixed and sent again. CRLF line ends,
 * UTF-8 with a byte-order mark, the same cell rules as every other CSV (`csvField`).
 */
export function reconciliationCsv(
  headers: readonly string[],
  rows: readonly StoredOutcome[],
  sourceRows: number = rows.length,
  personLabel = 'Person',
): string {
  // Runs saved before T-1029 have no `person`; the column shows only when some row names one (D-396).
  const hasPerson = rows.some((row) => (row.person ?? '') !== '');
  const lines = [
    [
      'Row',
      'Id in the old system',
      'Result',
      'Why',
      ...(hasPerson ? [personLabel] : []),
      ...headers,
    ]
      .map(csvField)
      .join(','),
    ...rows.map((row) =>
      [
        String(row.row),
        row.externalId,
        DATA_MIGRATION_OUTCOME_LABEL[row.outcome],
        row.reason,
        ...(hasPerson ? [row.person ?? ''] : []),
        ...row.cells,
      ]
        .map(csvField)
        .join(','),
    ),
  ];
  if (rows.length !== sourceRows) {
    lines.push(
      csvField(
        `Incomplete: only ${rows.length} of ${sourceRows} source rows were recorded. The import stopped early; send the file again to finish.`,
      ),
    );
  }
  return BOM + lines.join('\r\n') + '\r\n';
}

/**
 * The report of an import whose row details the retention job cleared (T-1060, D-560): the file's header row, then one line
 * that says so with the counts that were kept. Not an "Incomplete" line: the import finished, its details are gone.
 */
export function purgedReconciliationCsv(
  headers: readonly string[],
  purgedAt: Date,
  counts: {
    created: number;
    updated?: number;
    skipped: number;
    failed: number;
    sourceRows: number;
  },
): string {
  const note = `Details purged: the row-by-row results of this import were cleared on ${indiaDay(purgedAt)} under the data retention policy. Kept counts: ${counts.sourceRows} source rows, ${counts.created} created, ${counts.updated ? `${counts.updated} updated, ` : ''}${counts.skipped} skipped, ${counts.failed} failed.`;
  return (
    BOM +
    [headers.map(csvField).join(','), csvField(note)].join('\r\n') +
    '\r\n'
  );
}
