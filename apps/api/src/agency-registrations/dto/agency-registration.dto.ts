import {
  AGENCY_NAME_MAX,
  AGENCY_OWNER_NAME_MAX,
  AGENCY_PASSWORD_MAX,
  AGENCY_PASSWORD_MIN,
  AGENCY_REGISTRATION_STATUSES,
  AGENCY_REJECTION_REASON_MAX,
  type AgencyRegistrationStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import {
  PHONE_MESSAGE,
  PHONE_PATTERN,
  toPhone,
} from '../../candidates/phone.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim } from '../../common/text.js';

const emailTransform = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? normalizeEmail(value) : value;

/** What an agency types on the public signup page. */
export class RegisterAgencyDto {
  @ApiProperty({ example: 'Deepa Staffing', maxLength: AGENCY_NAME_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the agency name.' })
  @MaxLength(AGENCY_NAME_MAX)
  agencyName: string;

  @ApiProperty({ example: 'Deepa', maxLength: AGENCY_OWNER_NAME_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter your name.' })
  @MaxLength(AGENCY_OWNER_NAME_MAX)
  ownerName: string;

  @ApiProperty({ example: 'deepa@example.test' })
  @Transform(emailTransform)
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '9876543210' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === ''
      ? null
      : toPhone({ value }),
  )
  @IsOptional()
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  phone?: string | null;

  /** The Owner's first password. Only its argon2 hash is stored, and only until the decision. */
  @ApiProperty({ format: 'password', minLength: AGENCY_PASSWORD_MIN })
  @IsString()
  @MinLength(AGENCY_PASSWORD_MIN, {
    message: `Use at least ${AGENCY_PASSWORD_MIN} characters for the password.`,
  })
  @MaxLength(AGENCY_PASSWORD_MAX)
  password: string;
}

export class ResendVerificationDto {
  @ApiProperty({ example: 'deepa@example.test' })
  @Transform(emailTransform)
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email: string;
}

export class VerifyAgencyEmailDto {
  @ApiProperty({
    description: 'The secret from the link in the verification email.',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/, {
    message: 'This verification link is not valid or has expired.',
  })
  token: string;
}

export class ListAgencyRegistrationsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: AGENCY_REGISTRATION_STATUSES })
  @IsOptional()
  @IsIn(AGENCY_REGISTRATION_STATUSES, { message: 'Choose a valid status.' })
  status?: AgencyRegistrationStatus;
}

export class RejectAgencyRegistrationDto {
  @ApiProperty({ maxLength: AGENCY_REJECTION_REASON_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the reason for rejecting this request.' })
  @MaxLength(AGENCY_REJECTION_REASON_MAX)
  reason: string;
}
