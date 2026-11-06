import type { MigrationRunResponse } from './dto/data-migration.response.js';

/** What one run needs to answer the list and the undo (T-870, T-1031). */
export const RUN_SELECT = {
  id: true,
  entity: true,
  fileName: true,
  sourceRows: true,
  createdRows: true,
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

export function runResponse(r: RunRow): MigrationRunResponse {
  return {
    id: r.id,
    entity: r.entity,
    fileName: r.fileName,
    sourceRows: r.sourceRows,
    created: r.createdRows,
    skipped: r.skippedRows,
    failed: r.failedRows,
    incomplete: r.createdRows + r.skippedRows + r.failedRows !== r.sourceRows,
    byName: r.createdBy.name,
    createdAt: r.createdAt.toISOString(),
    detailsPurgedAt: r.outcomesPurgedAt?.toISOString() ?? null,
    undoneAt: r.undoneAt?.toISOString() ?? null,
    undoneBy: r.undoneBy?.name ?? null,
    undoneReason: r.undoneReason,
    undoneRows: r.undoneRows,
  };
}
