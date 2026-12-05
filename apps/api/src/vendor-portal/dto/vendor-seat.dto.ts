import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import { IsEmailAddress } from '../../common/contact-validators.js';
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
  @IsEmailAddress()
  @MaxLength(254)
  email: string;

  /** The first password; only its argon2 hash is stored. Share it with the recruiter yourself. */
  @ApiProperty({ format: 'password', minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Use at least 8 characters for the password.' })
  @MaxLength(256)
  password: string;

  /** Most open submissions this seat may hold at once; leave out for no limit (T-1141). */
  @ApiPropertyOptional({ type: 'integer', nullable: true, minimum: 1 })
  @IsOptional()
  @IsInt({ message: 'Enter the limit as a whole number.' })
  @Min(1, { message: 'The limit must be at least 1.' })
  @Max(100000, { message: 'The limit must be at most 100000.' })
  maxOpenSubmissions?: number | null;
}

/** Sets or clears one seat's cap (T-1141, D-903). */
export class SetVendorSeatCapDto {
  /** A whole number of open submissions; `null` removes the seat's limit. */
  @ApiProperty({ type: 'integer', nullable: true, minimum: 1 })
  @ValidateIf((_, v) => v !== null)
  @IsInt({ message: 'Enter the limit as a whole number, or clear it.' })
  @Min(1, { message: 'The limit must be at least 1.' })
  @Max(100000, { message: 'The limit must be at most 100000.' })
  maxOpenSubmissions: number | null;
}

export class ResetVendorSeatPasswordDto {
  @ApiProperty({ format: 'password', minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Use at least 8 characters for the password.' })
  @MaxLength(256)
  password: string;
}
