import {
  CLIENT_ONBOARDING_DOCUMENT_KINDS,
  CLIENT_ONBOARDING_INVITE_MAX_DAYS,
  CLIENT_ONBOARDING_STATUSES,
  type ClientOnboardingDocumentKind,
  type ClientOnboardingStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsEmailAddress } from '../../common/contact-validators.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';

export const ONBOARDING_REASON_MAX = 500;

export const INVITE_STATES = ['OPEN', 'USED', 'EXPIRED', 'REVOKED'] as const;
export type InviteState = (typeof INVITE_STATES)[number];

export class CreateOnboardingInviteDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Who the link is for. The client sees it as a greeting.',
    example: 'Deepa Textiles',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString({ message: 'Write who the link is for as text.' })
  @MaxLength(160, {
    message: 'Who the link is for can be at most 160 characters.',
  })
  companyHint?: string | null;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: CLIENT_ONBOARDING_INVITE_MAX_DAYS,
    description: 'Days the link stays open. Default 14.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Days must be a whole number.' })
  @Min(1, { message: 'The link must stay open at least 1 day.' })
  @Max(CLIENT_ONBOARDING_INVITE_MAX_DAYS, {
    message: `The link can stay open at most ${CLIENT_ONBOARDING_INVITE_MAX_DAYS} days.`,
  })
  days?: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Email the link to this address. 409 while email is not set up.',
    example: 'deepa@example.test',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsEmailAddress()
  @MaxLength(254, { message: 'The email can be at most 254 characters.' })
  email?: string | null;
}

export class ListOnboardingInvitesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: INVITE_STATES })
  @IsOptional()
  @IsIn(INVITE_STATES, { message: 'Choose a valid link state.' })
  state?: InviteState;
}

export class ListOnboardingSubmissionsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: CLIENT_ONBOARDING_STATUSES })
  @IsOptional()
  @IsIn(CLIENT_ONBOARDING_STATUSES, { message: 'Choose a valid status.' })
  status?: ClientOnboardingStatus;
}

export class ApproveOnboardingDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Who runs the new client. Owner only: a Manager always runs it themselves.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose the manager who runs this client.' })
  managerId?: string;

  @ApiPropertyOptional({
    description:
      "Copy the submission's AGREEMENT documents (PDF only) into a new draft agreement of the client, the first as version 1.",
  })
  @IsOptional()
  @IsBoolean({ message: 'Say yes or no to copying the agreement.' })
  copyAgreement?: boolean;
}

export class RejectOnboardingDto {
  @ApiProperty({ maxLength: ONBOARDING_REASON_MAX })
  @Transform(trim)
  @IsString({ message: 'Say why this submission is rejected.' })
  @IsNotEmpty({ message: 'Say why this submission is rejected.' })
  @MaxLength(ONBOARDING_REASON_MAX, {
    message: `The reason can be at most ${ONBOARDING_REASON_MAX} characters.`,
  })
  reason: string;
}

export class OnboardingDocumentQuery {
  @ApiProperty({ enum: CLIENT_ONBOARDING_DOCUMENT_KINDS })
  @IsIn(CLIENT_ONBOARDING_DOCUMENT_KINDS, {
    message: 'Choose what kind of document this is.',
  })
  kind: ClientOnboardingDocumentKind;
}
