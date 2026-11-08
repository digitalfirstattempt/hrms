import { Prisma } from '../generated/prisma/client.js';
import type { MigrationRunResponse } from './dto/data-migration.response.js';

/** What one run needs to answer the list and the undo (T-870, T-1031). */
export const RUN_SELECT = {
  id: true,
  entity: true,
  fileName: true,
  sourceRows: true,
  createdRows: true,
  updatedRows: true,
  skippedRows: true,
  failedRows: true,
  createdAt: true,
  outcomesPurgedAt: true,
  createdBy: { select: { name: true } },
  undoneAt: true,
  undoneReason: true,
  undoneRows: true,
  undoneBy: { select: { name: true } },
} as const;

type RunRow = {
  id: string;
  entity: MigrationRunResponse['entity'];
  fileName: string;
  sourceRows: number;
  createdRows: number;
  updatedRows: number;
  skippedRows: number;
  failedRows: number;
  createdAt: Date;
  outcomesPurgedAt: Date | null;
  createdBy: { name: string };
  undoneAt: Date | null;
  undoneReason: string | null;
  undoneRows: number | null;
  undoneBy: { name: string } | null;
};

/**
 * The names the rows of each run were given to (the Manager of a client, the owner of a candidate), read from the `person`
 * the import stored on every outcome, as the reconciliation report does (T-1230, D-396): one query for the whole page, by
 * run id. A run saved before T-1029, one with no owner column and one whose details were purged name nobody.
 */
export async function runPeople(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  runIds: readonly string[],
): Promise<Map<string, string[]>> {
  if (runIds.length === 0) return new Map();
  const rows = await db.$queryRaw<{ id: string; people: string[] }[]>`
    SELECT r.id, array_agg(DISTINCT o.person ORDER BY o.person) AS people
    FROM migration_runs r
    CROSS JOIN LATERAL (
      SELECT outcome->>'person' AS person FROM jsonb_array_elements(r.outcomes) AS outcome
    ) o
    WHERE r.id IN (${Prisma.join([...runIds])})
      AND r."outcomesPurgedAt" IS NULL
      AND COALESCE(o.person, '') <> ''
    GROUP BY r.id`;
  return new Map(rows.map((row) => [row.id, row.people]));
}

export function runResponse(
  r: RunRow,
  people: readonly string[] = [],
): MigrationRunResponse {
  return {
    id: r.id,
    entity: r.entity,
    fileName: r.fileName,
    sourceRows: r.sourceRows,
    created: r.createdRows,
    updated: r.updatedRows,
    skipped: r.skippedRows,
    failed: r.failedRows,
    incomplete:
      r.createdRows + r.updatedRows + r.skippedRows + r.failedRows !==
      r.sourceRows,
    byName: r.createdBy.name,
    people: [...people],
    createdAt: r.createdAt.toISOString(),
    detailsPurgedAt: r.outcomesPurgedAt?.toISOString() ?? null,
    undoneAt: r.undoneAt?.toISOString() ?? null,
    undoneBy: r.undoneBy?.name ?? null,
    undoneReason: r.undoneReason,
    undoneRows: r.undoneRows,
  };
}
