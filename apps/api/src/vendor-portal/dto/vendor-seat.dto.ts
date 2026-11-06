import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import { trim } from '../../common/text.js';

/** A restricted recruiter seat made by the vendor's main login (T-886, D-369). */
export class CreateVendorSeatDto {
  @ApiProperty({ example: 'Deepa' })
  @Transform(trim)
  @IsString({ message: 'Enter the recruiter name.' })
  @MinLength(1, { message: 'Enter the recruiter name.' })
  @MaxLength(120)
  name: string;

  /** Stored lower-case (D-009). Must not be any other login's email. */
  @ApiProperty({ example: 'recruiter@agency.example' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email: string;

  /** The first password; only its argon2 hash is stored. Share it with the recruiter yourself. */
  @ApiProperty({ format: 'password', minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Use at least 8 characters for the password.' })
  @MaxLength(256)
  password: string;
}

export class ResetVendorSeatPasswordDto {
  @ApiProperty({ format: 'password', minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Use at least 8 characters for the password.' })
  @MaxLength(256)
  password: string;
}
