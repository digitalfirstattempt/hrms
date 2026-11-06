import {
  AGREEMENT_RENEWAL_STATUSES,
  AGREEMENT_RENEWAL_VIEWS,
  RENEWAL_NOTE_MAX,
  type AgreementRenewalView,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { OptionalDay } from '../../common/optional-day.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';

/** The text fields of a renewal; the PDF travels as the multipart `file`. */
export class RenewClientAgreementDto {
  /** `YYYY-MM-DD`. The new expiry; it must be after the current one. */
  @ApiProperty({ type: String, format: 'date', example: '2028-03-31' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the new expiry date as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real new expiry date as YYYY-MM-DD.' },
  )
  expiresOn: string;

  /** `YYYY-MM-DD`. Leave out to keep the current effective date. */
  @OptionalDay('new effective date', '2027-04-01')
  effectiveOn?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: RENEWAL_NOTE_MAX,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(RENEWAL_NOTE_MAX)
  note?: string | null;
}

/** A decision that the agreement will not renew, or that it lapsed. The reason is required. */
export class MarkAgreementRenewalDto {
  @ApiProperty({
    enum: AGREEMENT_RENEWAL_STATUSES.filter((s) => s !== 'RENEWED'),
    description: 'RENEWED is set only by renewing with a new file.',
  })
  @IsIn(['NOT_RENEWING', 'LAPSED'], {
    message: 'Choose not renewing or lapsed.',
  })
  status: 'NOT_RENEWING' | 'LAPSED';

  @ApiProperty({ maxLength: RENEWAL_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why.' })
  @MaxLength(RENEWAL_NOTE_MAX)
  note: string;
}

/** `q` matches the agreement title or the client name. Default view is `OPEN`. */
export class ListAgreementRenewalsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: AGREEMENT_RENEWAL_VIEWS, default: 'OPEN' })
  @IsOptional()
  @IsIn(AGREEMENT_RENEWAL_VIEWS, { message: 'Choose a valid view.' })
  view?: AgreementRenewalView;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;
}
