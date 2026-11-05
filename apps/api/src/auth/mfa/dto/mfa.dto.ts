import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { SessionUser } from '../../dto/session-user.response.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** The proof of a right password that `POST /auth/login` returned with a 202 (T-866). */
export class MfaChallengeDto {
  @ApiProperty({ description: 'The `challenge` from the 202 sign-in answer.' })
  @IsString()
  @IsNotEmpty({ message: 'Sign in again.' })
  @MaxLength(2048)
  challenge: string;
}

/** A challenge and the code that finishes the sign-in. */
export class MfaVerifyDto extends MfaChallengeDto {
  @ApiProperty({
    example: '123456',
    description:
      'The 6-digit code from the authenticator app, or an unused recovery code.',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the 6-digit code.' })
  @MaxLength(32)
  code: string;
}

/** A code from the signed-in person. */
export class MfaCodeDto {
  @ApiProperty({ example: '123456' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the 6-digit code.' })
  @MaxLength(32)
  code: string;
}

/** Turning the second factor off needs the password and a current code. */
export class MfaDisableDto extends MfaCodeDto {
  @ApiProperty({ format: 'password' })
  @IsString()
  @IsNotEmpty({ message: 'Enter your password.' })
  @MaxLength(256)
  password: string;
}

/** The Owner's reset of someone's second factor: their own current code, when they have one on. */
export class MfaResetDto {
  @ApiProperty({
    required: false,
    example: '123456',
    description:
      "The Owner's own current 6-digit code or an unused recovery code. Required when the Owner has two-step verification on; ignored otherwise.",
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(32)
  code?: string;
}

/** The 202 answer of a sign-in that still needs a code. No session cookie is set. */
export class MfaChallengeResponse {
  @ApiProperty({ enum: [true] })
  mfaRequired: true;

  @ApiProperty({
    description: 'Send it back with the code. Valid for 5 minutes.',
  })
  challenge: string;

  @ApiProperty({
    description:
      'True when the person has no second factor yet and must set one up before signing in.',
  })
  enrolmentRequired: boolean;
}

/** What an authenticator app needs. Shown once; the secret is never readable again. */
export class MfaSetupResponse {
  @ApiProperty({ description: 'The secret, base32, to type into an app.' })
  secret: string;

  @ApiProperty({ description: 'The `otpauth://` link a QR code carries.' })
  otpauthUrl: string;
}

export class MfaRecoveryCodesResponse {
  @ApiProperty({
    type: [String],
    description: 'Single-use codes, shown once. Only their hashes are kept.',
  })
  recoveryCodes: string[];
}

/** A required enrolment finished: the signed-in user and the recovery codes. */
export class MfaEnrolResponse extends MfaRecoveryCodesResponse {
  @ApiProperty({ type: SessionUser })
  user: SessionUser;
}

export class MfaStatusResponse {
  @ApiProperty()
  enabled: boolean;

  @ApiProperty({
    description: 'True when this role must have two-step verification on.',
  })
  required: boolean;

  @ApiProperty()
  recoveryCodesLeft: number;
}
