import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { AGENCY_CODE_PATTERN } from '@fa/shared';
import { normalizeEmail } from '../email.js';
import { trimOrNull } from '../../common/text.js';

export class LoginDto {
  @ApiProperty({ example: 'deepa@example.com' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email: string;

  @ApiProperty({ format: 'password' })
  @IsString()
  @IsNotEmpty({ message: 'Enter your password.' })
  @MaxLength(256)
  password: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'AGY-0002',
    description:
      'The agency code, only for an email that is used in more than one agency (T-1502, D-800). Left out, the password picks the agency.',
  })
  @IsOptional()
  @Transform(trimOrNull)
  @Matches(AGENCY_CODE_PATTERN, {
    message: 'Enter your agency code, like AGY-0001.',
  })
  agency?: string | null;
}
