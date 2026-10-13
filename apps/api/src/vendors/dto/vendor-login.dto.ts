import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';

/** The vendor's portal login, made by staff (T-701, D-038). The vendor signs in with it. */
export class CreateVendorLoginDto {
  /** Stored lower-case (D-009). Must not belong to another vendor login. */
  @ApiProperty({ example: 'contact@agency.example' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email: string;

  /** The first password; only its argon2 hash is stored. Share it with the vendor yourself. */
  @ApiProperty({ format: 'password', minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Use at least 8 characters for the password.' })
  @MaxLength(256)
  password: string;
}

/** A new password for an existing vendor login. */
export class ResetVendorLoginDto {
  @ApiProperty({ format: 'password', minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Use at least 8 characters for the password.' })
  @MaxLength(256)
  password: string;
}
