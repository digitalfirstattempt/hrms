import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDefined,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import { PHONE_MESSAGE, PHONE_PATTERN } from '@fa/shared';

import { toPhone } from '../phone.js';

const NOTHING_TO_CHECK = 'Enter a phone number or an email to check.';

/** A phone number, an email, or both, normalised the same way as on create. */
export class CheckDuplicatesQuery {
  @ApiPropertyOptional({ example: '+91 98765 43210' })
  @Transform(toPhone)
  @ValidateIf(
    (o: CheckDuplicatesQuery) => o.phone !== undefined || o.email === undefined,
  )
  @IsDefined({ message: NOTHING_TO_CHECK })
  @IsString()
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  phone?: string;

  @ApiPropertyOptional({ example: 'deepa@example.test' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email?: string;
}
