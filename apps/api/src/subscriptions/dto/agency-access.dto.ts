import {
  AGENCY_ACCESS_NOTICES,
  AGENCY_ACCESS_STATES,
  BILLING_INTERVALS,
  SUBSCRIPTION_STATUSES,
  type AgencyAccessNotice,
  type AgencyAccessState,
  type BillingInterval,
  type Page,
  type SubscriptionStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

const REASON_MAX = 500;

/** `GET /subscription/access`: what the shell shows (T-826, F-093, D-750). For every signed-in role of the agency. */
export class AgencyAccessResponse {
  @ApiProperty({ enum: AGENCY_ACCESS_STATES })
  state: AgencyAccessState;

  @ApiProperty({ enum: AGENCY_ACCESS_NOTICES, nullable: true })
  notice: AgencyAccessNotice | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'The end of the trial or paid period the notice is about.',
  })
  periodEnd: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the state gets stricter.',
  })
  nextStateAt: string | null;

  @ApiProperty({ enum: AGENCY_ACCESS_STATES, nullable: true })
  nextState: AgencyAccessState | null;

  @ApiProperty({ description: 'True for the agency Owner.' })
  canManageSubscription: boolean;
}

export class SuspendAgencyDto {
  @ApiProperty({ description: 'Why the agency is suspended.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the reason for the suspension.' })
  @MaxLength(REASON_MAX, {
    message: `The reason can be at most ${REASON_MAX} characters.`,
  })
  reason: string;
}

export class ReactivateAgencyDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(REASON_MAX, {
    message: `The note can be at most ${REASON_MAX} characters.`,
  })
  note?: string | null;
}

/** One agency in the platform's list. */
export class PlatformSubscriptionResponse {
  @ApiProperty({ format: 'uuid' })
  agencyId: string;

  @ApiProperty()
  agencyName: string;

  @ApiProperty({ enum: SUBSCRIPTION_STATUSES })
  status: SubscriptionStatus;

  @ApiProperty()
  planName: string;

  @ApiProperty({ enum: BILLING_INTERVALS })
  interval: BillingInterval;

  @ApiProperty({ type: String, format: 'date-time' })
  currentPeriodEnd: string;

  @ApiProperty({ enum: AGENCY_ACCESS_STATES })
  access: AgencyAccessState;

  @ApiProperty({ description: 'The platform suspended this agency.' })
  suspendedByPlatform: boolean;
}

export class PlatformSubscriptionPage implements Page<PlatformSubscriptionResponse> {
  @ApiProperty({ type: [PlatformSubscriptionResponse] })
  items: PlatformSubscriptionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
