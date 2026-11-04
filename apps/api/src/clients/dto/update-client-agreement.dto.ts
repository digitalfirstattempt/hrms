import {
  CLIENT_AGREEMENT_KINDS,
  CLIENT_AGREEMENT_STATUSES,
  CLIENT_AGREEMENT_TITLE_MAX,
  type ClientAgreementKind,
  type ClientAgreementStatus,
} from '@fa/shared';
import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { trim } from '../../common/text.js';
import { CreateClientAgreementDto } from './create-client-agreement.dto.js';

const given = (_: object, value: unknown) => value !== undefined;

/**
 * Every create field, all optional: a missing field is left unchanged. Only `expiresOn` accepts
 * `null` (to clear it); the other four are required columns, so `null` is a 400. `PartialType`
 * makes every field `@IsOptional()`, which lets `null` through, so those four are restated.
 */
export class UpdateClientAgreementDto extends PartialType(
  CreateClientAgreementDto,
  { skipNullProperties: false },
) {
  @ApiPropertyOptional({ enum: CLIENT_AGREEMENT_KINDS })
  @ValidateIf(given)
  @IsIn(CLIENT_AGREEMENT_KINDS, { message: 'Choose MSA or addendum.' })
  declare kind?: ClientAgreementKind;

  @ApiPropertyOptional({ example: 'Master services agreement 2026' })
  @Transform(trim)
  @ValidateIf(given)
  @IsString()
  @IsNotEmpty({ message: 'Enter the agreement title.' })
  @MaxLength(CLIENT_AGREEMENT_TITLE_MAX)
  declare title?: string;

  @ApiPropertyOptional({ enum: CLIENT_AGREEMENT_STATUSES })
  @ValidateIf(given)
  @IsIn(CLIENT_AGREEMENT_STATUSES, { message: 'Choose a valid status.' })
  declare status?: ClientAgreementStatus;

  @ApiPropertyOptional({ type: String, format: 'date', example: '2026-04-01' })
  @ValidateIf(given)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the effective date as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real effective date as YYYY-MM-DD.' },
  )
  declare effectiveOn?: string;
}
