import {
  REQUIREMENT_STATUS_REQUEST_STATUSES,
  type Page,
  type RequirementStatusRequestStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { trim } from '../../common/text.js';
import { AssigneeSummary } from './requirement.response.js';

/** A Team Lead's ask to change a JD's replacement days (T-1746, D-2360). Null asks to clear them; the reason is mandatory. */
export class CreateReplacementDaysRequestDto {
  @ApiProperty({ type: Number, nullable: true, minimum: 0, maximum: 3650 })
  @ValidateIf((_, v) => v !== null)
  @IsInt({ message: 'Enter the replacement days as a whole number.' })
  @Min(0, { message: 'Replacement days cannot be negative.' })
  @Max(3650, { message: 'Replacement days can be at most 3650.' })
  replacementDays: number | null;

  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason for the request.' })
  @MaxLength(500, { message: 'Keep the reason under 500 characters.' })
  reason: string;
}

/** One replacement days request with who asked, why and the decision (T-1746). */
export class ReplacementDaysRequestResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: "The JD's replacement days when asked; null = none.",
  })
  fromDays: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The days asked for; null = clear them.',
  })
  toDays: number | null;

  @ApiProperty()
  reason: string;

  @ApiProperty({ enum: REQUIREMENT_STATUS_REQUEST_STATUSES })
  status: RequirementStatusRequestStatus;

  @ApiProperty({ type: AssigneeSummary })
  requestedBy: AssigneeSummary;

  @ApiPropertyOptional({ type: AssigneeSummary, nullable: true })
  decidedBy: AssigneeSummary | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The reason given when it was rejected.',
  })
  decisionNote: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ReplacementDaysRequestPage implements Page<ReplacementDaysRequestResponse> {
  @ApiProperty({ type: [ReplacementDaysRequestResponse] })
  items: ReplacementDaysRequestResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
