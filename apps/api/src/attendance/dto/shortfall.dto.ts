import {
  BREAK_CATEGORIES,
  SHORTFALL_STATUSES,
  type BreakCategory,
  type Page,
  type ShortfallStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { PersonSummary } from '../../common/person-summary.response.js';
import { trimOrNull } from '../../common/text.js';

/** `POST /attendance/break/start`: what the break is called. Optional, so an old client still starts a plain break. */
export class StartBreakDto {
  @ApiPropertyOptional({ enum: BREAK_CATEGORIES })
  @IsOptional()
  @IsIn(BREAK_CATEGORIES, { message: 'Choose break, lunch or tea.' })
  category?: BreakCategory;
}

/** `GET /attendance/shortfalls`: shortfalls in the caller's scope, newest first. */
export class ListShortfallsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: SHORTFALL_STATUSES })
  @IsOptional()
  @IsIn(SHORTFALL_STATUSES, { message: 'Choose a valid status.' })
  status?: ShortfallStatus;
}

/** `POST /attendance/shortfalls/:id/approve`. The remark is required: approving makes the day a half day (D-1726). */
export class ApproveShortfallDto {
  @ApiProperty({ example: 'Client call ran over; counts as a half day.' })
  @Transform(trimOrNull)
  @IsString({ message: 'Add a remark for approving.' })
  @IsNotEmpty({ message: 'Add a remark for approving.' })
  @MaxLength(500)
  note: string;
}

/** `POST /attendance/shortfalls/:id/reject`. The reason is required. */
export class RejectShortfallDto {
  @ApiProperty({ example: 'No approved reason for the missing hours.' })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for rejecting.' })
  @IsNotEmpty({ message: 'Give a reason for rejecting.' })
  @MaxLength(500)
  note: string;
}

export class ShortfallResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: PersonSummary })
  person: PersonSummary;

  @ApiProperty({ type: String, format: 'date' })
  day: string;

  @ApiProperty({ type: Number })
  targetMinutes: number;

  @ApiProperty({ type: Number })
  shortMinutes: number;

  @ApiProperty({ enum: SHORTFALL_STATUSES })
  status: ShortfallStatus;

  @ApiProperty({ type: PersonSummary, nullable: true })
  decidedBy: PersonSummary | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** The caller may approve or reject it: still pending, and they are the person's manager or the Owner. */
  @ApiProperty()
  canDecide: boolean;

  /** Approved: the day counts as a half day (T-1726). Pending and rejected do not. */
  @ApiProperty()
  countsAsHalfDay: boolean;
}

export class ShortfallPage implements Page<ShortfallResponse> {
  @ApiProperty({ type: [ShortfallResponse] })
  items: ShortfallResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
