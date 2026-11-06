import {
  RATE_ESCALATION_KINDS,
  RATE_ESCALATION_MAX_BASIS_POINTS,
  RATE_ESCALATION_MAX_LEAD_DAYS,
  RATE_ESCALATION_MAX_REPEAT_MONTHS,
  RATE_ESCALATION_STATUSES,
  RENEWAL_NOTE_MAX,
  FEE_REVISION_NOTE_MAX,
  type RateEscalationKind,
  type RateEscalationStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { OptionalDay } from '../../common/optional-day.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';
import { SetClientCommercialDto } from './set-client-commercial.dto.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A schedule that proposes dated fee revisions (T-908, D-363). PERCENT needs `basisPoints`; FIXED_TERMS needs `terms` and never repeats. The API checks the rest. */
export class CreateRateEscalationDto {
  @ApiProperty({ enum: RATE_ESCALATION_KINDS })
  @IsIn(RATE_ESCALATION_KINDS, { message: 'Choose how the rate rises.' })
  kind: RateEscalationKind;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: RATE_ESCALATION_MAX_BASIS_POINTS,
    description: 'PERCENT: the rise in basis points (500 = +5%).',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the rise in basis points.' })
  @Min(1, { message: 'The rise must be above zero.' })
  @Max(RATE_ESCALATION_MAX_BASIS_POINTS, {
    message: 'The rise cannot pass 100%.',
  })
  basisPoints?: number | null;

  @ApiPropertyOptional({
    type: SetClientCommercialDto,
    nullable: true,
    description: 'FIXED_TERMS: the terms to propose.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SetClientCommercialDto)
  terms?: SetClientCommercialDto | null;

  /** The first effective day, today or later. */
  @ApiProperty({ type: String, format: 'date', example: '2027-04-01' })
  @Matches(DAY, { message: 'Enter the first effective date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real effective date.' })
  nextOn: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: RATE_ESCALATION_MAX_REPEAT_MONTHS,
    description: 'Months between occurrences; leave out to happen once.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the months between rises as a whole number.' })
  @Min(1, { message: 'The months between rises must be at least 1.' })
  @Max(RATE_ESCALATION_MAX_REPEAT_MONTHS, {
    message: 'The months between rises are too many.',
  })
  repeatMonths?: number | null;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: RATE_ESCALATION_MAX_LEAD_DAYS,
    description:
      'How many days before the effective day a revision may be proposed.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the lead time in whole days.' })
  @Min(0, { message: 'The lead time cannot be negative.' })
  @Max(RATE_ESCALATION_MAX_LEAD_DAYS, { message: 'The lead time is too long.' })
  leadDays?: number;

  /** Becomes the reason on each revision it proposes. */
  @ApiProperty({ maxLength: FEE_REVISION_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why the rate rises.' })
  @MaxLength(FEE_REVISION_NOTE_MAX)
  reason: string;
}

/** Propose the next revision now. A day later than the schedule's own may be given when its day has passed. */
export class ProposeRateEscalationDto {
  @OptionalDay('effective date', '2027-04-01')
  effectiveFrom?: string | null;
}

/** An optional note on a skip or an end. */
export class RateEscalationNoteDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: RENEWAL_NOTE_MAX,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(RENEWAL_NOTE_MAX)
  note?: string | null;
}

/** `q` matches the client name. Default status is ACTIVE. */
export class ListRateEscalationsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: RATE_ESCALATION_STATUSES, default: 'ACTIVE' })
  @IsOptional()
  @IsIn(RATE_ESCALATION_STATUSES, { message: 'Choose a valid status.' })
  status?: RateEscalationStatus;

  @ApiPropertyOptional({
    description: 'Only active schedules whose revision may be proposed now.',
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Due must be true or false.' })
  due?: boolean;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;
}
