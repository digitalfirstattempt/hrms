import {
  MONTH_PATTERN,
  STAFFING_EXTRA_KINDS,
  STAFFING_EXTRA_MARKUP_MAX_BASIS_POINTS,
  STAFFING_EXTRA_NOTE_MAX,
  STAFFING_EXTRA_PAISE_MAX,
  STAFFING_EXTRA_STATUSES,
  STAFFING_EXTRA_TEXT_MAX,
  STAFFING_EXTRA_TREATMENTS,
  type StaffingExtraKind,
  type StaffingExtraStatus,
  type StaffingExtraTreatment,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `POST /clients/:clientId/staffing-extras` (T-906, D-387, D-388): the treatment is chosen here and never changes. */
export class RecordStaffingExtraDto {
  @ApiProperty({ example: '2026-10', description: 'The work month, YYYY-MM.' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  @ApiProperty({ enum: STAFFING_EXTRA_KINDS })
  @IsIn(STAFFING_EXTRA_KINDS, { message: 'Choose what is being billed.' })
  kind: StaffingExtraKind;

  @ApiProperty({ maxLength: STAFFING_EXTRA_TEXT_MAX })
  @Transform(trim)
  @IsString({ message: 'Describe what is being billed.' })
  @Matches(/\S/, { message: 'Describe what is being billed.' })
  @MaxLength(STAFFING_EXTRA_TEXT_MAX, {
    message: `Keep the description to ${STAFFING_EXTRA_TEXT_MAX} characters.`,
  })
  description: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The person it is for, when it is one person’s.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  employeeId?: string | null;

  @ApiProperty({
    minimum: 1,
    maximum: STAFFING_EXTRA_PAISE_MAX,
    description: 'What it cost, integer paise, before any markup and GST.',
  })
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'The amount must be above zero.' })
  @Max(STAFFING_EXTRA_PAISE_MAX, { message: 'That amount is too large.' })
  costPaise: number;

  @ApiProperty({ enum: STAFFING_EXTRA_TREATMENTS })
  @IsIn(STAFFING_EXTRA_TREATMENTS, { message: 'Choose how it is billed.' })
  treatment: StaffingExtraTreatment;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: STAFFING_EXTRA_MARKUP_MAX_BASIS_POINTS,
    description:
      'Basis points on the cost. Required for MARKUP, not allowed for PASS_THROUGH.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the markup in whole basis points.' })
  @Min(1, { message: 'Enter the markup between 0.01% and 100%.' })
  @Max(STAFFING_EXTRA_MARKUP_MAX_BASIS_POINTS, {
    message: 'Enter the markup between 0.01% and 100%.',
  })
  markupBasisPoints?: number | null;

  @ApiPropertyOptional({
    description:
      'A reimbursement billed at cost as a pure agent: outside GST value (D-1135). Only for REIMBURSEMENT at PASS_THROUGH; default false.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Say whether it is billed as a pure agent.' })
  pureAgent?: boolean;
}

/** The client's approval, evidence as for a timesheet (D-310): who, which day, and a note on how it came. */
export class ApproveStaffingExtraDto {
  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString({ message: 'Enter who at the client approved.' })
  @Matches(/\S/, { message: 'Enter who at the client approved.' })
  @MaxLength(120, { message: 'Keep the name to 120 characters.' })
  approverName: string;

  @ApiProperty({ type: String, format: 'date' })
  @Transform(trim)
  @Matches(DATE, { message: 'Enter the approval date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real approval date.' })
  approvedOn: string;

  @ApiProperty({ maxLength: STAFFING_EXTRA_NOTE_MAX })
  @Transform(trim)
  @IsString({ message: 'Say how the client approved (email, signed sheet).' })
  @Matches(/\S/, {
    message: 'Say how the client approved (email, signed sheet).',
  })
  @MaxLength(STAFFING_EXTRA_NOTE_MAX, {
    message: `Keep the note to ${STAFFING_EXTRA_NOTE_MAX} characters.`,
  })
  note: string;
}

export class CancelStaffingExtraDto {
  @ApiProperty({ maxLength: STAFFING_EXTRA_NOTE_MAX })
  @Transform(trim)
  @IsString({ message: 'Give a reason.' })
  @Matches(/\S/, { message: 'Give a reason.' })
  @MaxLength(STAFFING_EXTRA_NOTE_MAX, {
    message: `Keep the reason to ${STAFFING_EXTRA_NOTE_MAX} characters.`,
  })
  reason: string;
}

export class ListStaffingExtrasQuery extends PaginationQuery {
  @ApiPropertyOptional({ example: '2026-10' })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month?: string;

  @ApiPropertyOptional({ enum: STAFFING_EXTRA_STATUSES })
  @IsOptional()
  @IsIn(STAFFING_EXTRA_STATUSES)
  status?: StaffingExtraStatus;
}

/** `PUT /clients/:clientId/staffing-extra-defaults` (T-1201, D-964): the treatment the form starts from for one kind. */
export class SetExtraDefaultDto {
  @ApiProperty({ enum: STAFFING_EXTRA_KINDS })
  @IsIn(STAFFING_EXTRA_KINDS, { message: 'Choose what is being billed.' })
  kind: StaffingExtraKind;

  @ApiProperty({ enum: STAFFING_EXTRA_TREATMENTS })
  @IsIn(STAFFING_EXTRA_TREATMENTS, { message: 'Choose how it is billed.' })
  treatment: StaffingExtraTreatment;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: STAFFING_EXTRA_MARKUP_MAX_BASIS_POINTS,
    description:
      'Basis points on the cost. Required for MARKUP, not allowed for PASS_THROUGH.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the markup in whole basis points.' })
  @Min(1, { message: 'Enter the markup between 0.01% and 100%.' })
  @Max(STAFFING_EXTRA_MARKUP_MAX_BASIS_POINTS, {
    message: 'Enter the markup between 0.01% and 100%.',
  })
  markupBasisPoints?: number | null;
}
