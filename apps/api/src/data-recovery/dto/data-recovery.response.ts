import {
  BUILDER_DATASETS,
  DATA_BACKUP_STATUSES,
  RESTORE_TEST_RESULTS,
  type BuilderDataset,
  type DataBackupStatus,
  type Page,
  type RestoreTestResult,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class DataExportResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: BUILDER_DATASETS })
  dataset: BuilderDataset;

  @ApiProperty({ type: String, format: 'date' })
  from: string;

  @ApiProperty({ type: String, format: 'date' })
  to: string;

  @ApiProperty()
  rowCount: number;

  @ApiProperty()
  byName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DataExportPage implements Page<DataExportResponse> {
  @ApiProperty({ type: [DataExportResponse] })
  items: DataExportResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class RestoreTestResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  backupId: string;

  @ApiProperty({ type: String, format: 'date-time' })
  backupCreatedAt: string;

  @ApiProperty({ enum: RESTORE_TEST_RESULTS })
  result: RestoreTestResult;

  @ApiProperty({ description: 'Tables compared with the backup’s manifest.' })
  tablesChecked: number;

  @ApiProperty({ description: 'Rows read back into the scratch tables.' })
  rowsRestored: number;

  @ApiProperty({
    type: [String],
    description:
      'One sentence per table or file problem; empty when it passed.',
  })
  problems: string[];

  @ApiProperty()
  byName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class RestoreTestPage implements Page<RestoreTestResponse> {
  @ApiProperty({ type: [RestoreTestResponse] })
  items: RestoreTestResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class LastRestoreTestResponse {
  @ApiProperty({ enum: RESTORE_TEST_RESULTS })
  result: RestoreTestResult;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

export class DataBackupResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DATA_BACKUP_STATUSES })
  status: DataBackupStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The file name inside the server’s backup folder.',
  })
  fileName: string | null;

  @ApiProperty({ type: Number, nullable: true })
  sizeBytes: number | null;

  @ApiProperty({ type: Number, nullable: true })
  tableCount: number | null;

  @ApiProperty({ type: Number, nullable: true })
  rowCount: number | null;

  @ApiProperty({ type: String, nullable: true })
  error: string | null;

  @ApiProperty()
  byName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finishedAt: string | null;

  @ApiProperty({ type: LastRestoreTestResponse, nullable: true })
  lastTest: LastRestoreTestResponse | null;
}

export class DataBackupPage implements Page<DataBackupResponse> {
  @ApiProperty({ type: [DataBackupResponse] })
  items: DataBackupResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
