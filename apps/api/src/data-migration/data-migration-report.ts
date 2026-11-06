import type { MigrationRowResponse } from './dto/data-migration.response.js';
import { DATA_MIGRATION_OUTCOME_LABEL } from '@fa/shared';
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
