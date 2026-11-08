import {
  DATA_MIGRATION_ENTITIES,
  DATA_MIGRATION_OUTCOMES,
  type DataMigrationEntity,
  type DataMigrationOutcome,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  IMPORT_FORMATS,
  type ImportFormatName,
} from '../../candidate-import/dto/candidate-import.response.js';

/** What the mapping step shows: the file's columns, a few rows and the mapping the API suggests. */
export class MigrationPreviewResponse {
  @ApiProperty({ enum: DATA_MIGRATION_ENTITIES })
  entity: DataMigrationEntity;

  @ApiProperty({ enum: IMPORT_FORMATS })
  format: ImportFormatName;

  /** The header row, one entry per column (an unnamed column is an empty string). */
  @ApiProperty({ type: [String] })
  headers: string[];

  /** The first rows, cell text per column, padded to the header length. */
  @ApiProperty({
    type: 'array',
    items: { type: 'array', items: { type: 'string' } },
  })
  sample: string[][];

  @ApiProperty({ example: 120 })
  rowCount: number;

  /** Field key to header text. A field with no matching column is left out. */
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { externalId: 'Id', name: 'Company' },
  })
  suggestedMapping: Partial<Record<string, string>>;
}

/** One source row and what became of it. */
export class MigrationRowResponse {
  /** The row of the file; the header is row 1. */
  @ApiProperty({ example: 4 })
  row: number;

  /** The id the old system gave this row (empty when the row had none). */
  @ApiProperty({ example: 'CL-1042' })
  externalId: string;

  @ApiProperty({ enum: DATA_MIGRATION_OUTCOMES })
  outcome: DataMigrationOutcome;

  /** One sentence for a skipped or failed row; empty for a created one. */
  @ApiProperty({ example: 'This id was already imported.' })
  reason: string;

  /** Name of the person the row's email column resolved to (the manager of a client, the owner of a candidate); empty when the row has no email or it did not resolve. */
  @ApiProperty({ example: 'Deepa' })
  person: string;

  /** The row exactly as the file had it, one cell per header. Only a failed row carries it. */
  @ApiProperty({ type: [String] })
  cells: string[];
}

/** The outcome of a migration import, or of a dry run (`validateOnly`), with every source row accounted for. */
export class MigrationResultResponse {
  @ApiProperty()
  validateOnly: boolean;

  @ApiProperty({ enum: DATA_MIGRATION_ENTITIES })
  entity: DataMigrationEntity;

  /** The saved run for an import (its report can be downloaded); `null` for a dry run, which keeps nothing. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  runId: string | null;

  /** Source rows in the file: created + updated + skipped + failed. */
  @ApiProperty({ example: 120 })
  total: number;

  /** Rows added. For a dry run, the rows an import would add. */
  @ApiProperty({ example: 100 })
  created: number;

  /** Update mode: rows of ids imported before whose blank fields were filled (each row's reason lists them). For a dry run, the rows that would be. */
  @ApiProperty({ example: 3 })
  updated: number;

  /** Rows whose id was imported before, so nothing was added. */
  @ApiProperty({ example: 15 })
  skipped: number;

  @ApiProperty({ example: 5 })
  failed: number;

  /** Things to check that do not stop the import, such as two clients with one name. */
  @ApiProperty({ type: [String] })
  warnings: string[];

  /** Every source row in file order. */
  @ApiProperty({ type: [MigrationRowResponse] })
  rows: MigrationRowResponse[];
}

export class MigrationRunResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DATA_MIGRATION_ENTITIES })
  entity: DataMigrationEntity;

  @ApiProperty({ example: 'clients.csv' })
  fileName: string;

  @ApiProperty()
  sourceRows: number;

  @ApiProperty()
  created: number;

  @ApiProperty()
  updated: number;

  @ApiProperty()
  skipped: number;

  @ApiProperty()
  failed: number;

  /** True when the outcome counts do not add up to the source rows: the import stopped early. */
  @ApiProperty()
  incomplete: boolean;

  @ApiProperty({ example: 'Deepa' })
  byName: string;

  /** Names of the people this run's records went to (the Managers of clients, the owners of candidates), A to Z; empty when the file had no owner column or the row details were purged. */
  @ApiProperty({ type: [String], example: ['Deepa'] })
  people: string[];

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  /** When the retention job cleared this import's row details (T-1060); null while they are kept. Its counts and report header stay. */
  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  detailsPurgedAt: string | null;

  /** When the Owner undid this import (T-1031); null while it stands. */
  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  undoneAt: string | null;

  @ApiProperty({ example: 'Deepa', nullable: true, type: String })
  undoneBy: string | null;

  @ApiProperty({ nullable: true, type: String })
  undoneReason: string | null;

  /** How many records the undo archived. */
  @ApiProperty({ nullable: true, type: Number })
  undoneRows: number | null;
}

export class MigrationRunPage implements Page<MigrationRunResponse> {
  @ApiProperty({ type: [MigrationRunResponse] })
  items: MigrationRunResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** What one kind of record looks like across every import so far. */
export class MigrationSummaryItem {
  @ApiProperty({ enum: DATA_MIGRATION_ENTITIES })
  entity: DataMigrationEntity;

  @ApiProperty({ description: 'Imports of this kind.' })
  runs: number;

  /** Source rows over all imports; a row sent again counts each time. */
  @ApiProperty()
  sourceRows: number;

  @ApiProperty()
  created: number;

  @ApiProperty()
  skipped: number;

  @ApiProperty()
  failed: number;

  /** Distinct ids of the old system now linked to a record here: what the migration has brought in. */
  @ApiProperty()
  linked: number;
}

export class MigrationSummaryResponse {
  @ApiProperty({ type: [MigrationSummaryItem] })
  items: MigrationSummaryItem[];
}
