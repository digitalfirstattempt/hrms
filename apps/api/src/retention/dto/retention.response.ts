import {
  RETENTION_CLASSES,
  RETENTION_TRIGGERS,
  type Page,
  type RetentionClass,
  type RetentionTrigger,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The last purge that deleted rows of one data class. */
export class RetentionLastRunResponse {
  @ApiProperty({ type: String, format: 'date-time' })
  at: string;

  @ApiProperty({ enum: RETENTION_TRIGGERS })
  trigger: RetentionTrigger;

  @ApiProperty({ description: 'Rows deleted by that purge.' })
  deleted: number;
}

/** One data class with its keep time and what a purge would delete now (T-869, D-207). */
export class RetentionPolicyResponse {
  @ApiProperty({ enum: RETENTION_CLASSES })
  dataClass: RetentionClass;

  @ApiProperty({
    description: 'Days a row is kept: the Owner’s setting or the default.',
  })
  days: number;

  @ApiProperty({ description: 'The keep time when the Owner has set none.' })
  defaultDays: number;

  @ApiProperty({ description: 'Shortest keep time this class accepts.' })
  minDays: number;

  @ApiProperty({ description: 'Longest keep time this class accepts.' })
  maxDays: number;

  @ApiProperty({
    description: 'Rows older than the keep time that the next purge deletes.',
  })
  expired: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the Owner last changed it; null while on the default.',
  })
  updatedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  updatedByName: string | null;

  @ApiProperty({ type: RetentionLastRunResponse, nullable: true })
  lastRun: RetentionLastRunResponse | null;
}

/** What one class lost in an Owner's purge. */
export class RetentionPurgedResponse {
  @ApiProperty({ enum: RETENTION_CLASSES })
  dataClass: RetentionClass;

  @ApiProperty()
  deleted: number;
}

export class RetentionRunResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: RETENTION_CLASSES })
  dataClass: RetentionClass;

  @ApiProperty({ enum: RETENTION_TRIGGERS })
  trigger: RetentionTrigger;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The Owner who ran it; null for the automatic job.',
  })
  ranByName: string | null;

  @ApiProperty()
  days: number;

  @ApiProperty()
  deleted: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class RetentionRunPage implements Page<RetentionRunResponse> {
  @ApiProperty({ type: [RetentionRunResponse] })
  items: RetentionRunResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
