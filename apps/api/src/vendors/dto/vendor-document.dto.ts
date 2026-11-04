import {
  MAX_VENDOR_DOCUMENT_INTERVAL_DAYS,
  MAX_VENDOR_DOCUMENT_NOTE,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { OptionalDay } from '../../common/optional-day.js';
import { trimOrNull } from '../../common/text.js';

/** An optional note kept with a re-verification or a reported change (T-885, D-250). */
export class VendorDocumentNoteDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_VENDOR_DOCUMENT_NOTE,
    example: 'Checked the cancelled cheque.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(MAX_VENDOR_DOCUMENT_NOTE, {
    message: `The note can be at most ${MAX_VENDOR_DOCUMENT_NOTE} characters.`,
  })
  note?: string | null;
}

/** A new review schedule for one document: either field may be left out to keep it; `expiresOn: null` clears the expiry. */
export class SetVendorDocumentScheduleDto {
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: MAX_VENDOR_DOCUMENT_INTERVAL_DAYS,
    example: 365,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the review interval in whole days.' })
  @Min(1, { message: 'The review interval is at least 1 day.' })
  @Max(MAX_VENDOR_DOCUMENT_INTERVAL_DAYS, {
    message: `The review interval is at most ${MAX_VENDOR_DOCUMENT_INTERVAL_DAYS} days.`,
  })
  reviewIntervalDays?: number;

  @OptionalDay('expiry date', '2027-03-31')
  expiresOn?: string | null;
}
