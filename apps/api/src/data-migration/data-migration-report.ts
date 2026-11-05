import type { MigrationRowResponse } from './dto/data-migration.response.js';
import { DATA_MIGRATION_OUTCOME_LABEL } from '@fa/shared';
import { csvField } from '../reports/report-csv.js';

/** Lets Excel read UTF-8 names correctly. */
const BOM = '﻿';

/**
 * The reconciliation report of one import (T-870, D-343): every source row with its id in the old system, what became
 * of it and why, then the file's own columns for a failed row so it can be fixed and sent again. CRLF line ends,
 * UTF-8 with a byte-order mark, the same cell rules as every other CSV (`csvField`).
 */
export function reconciliationCsv(
  headers: readonly string[],
  rows: readonly MigrationRowResponse[],
): string {
  const lines = [
    ['Row', 'Id in the old system', 'Result', 'Why', ...headers]
      .map(csvField)
      .join(','),
    ...rows.map((row) =>
      [
        String(row.row),
        row.externalId,
        DATA_MIGRATION_OUTCOME_LABEL[row.outcome],
        row.reason,
        ...row.cells,
      ]
        .map(csvField)
        .join(','),
    ),
  ];
  return BOM + lines.join('\r\n') + '\r\n';
}
