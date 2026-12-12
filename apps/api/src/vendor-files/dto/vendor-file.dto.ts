import {
  VENDOR_DOC_REQUEST_KINDS,
  VENDOR_FILE_NOTE_MAX,
  VENDOR_FILE_TITLE_MAX,
  type VendorDocRequestKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { OptionalDay } from '../../common/optional-day.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';

/** Archived files are left out unless `archived=true` (staff writers only, D-22461). */
export class ListVendorFilesQuery extends PaginationQuery {
  @ApiPropertyOptional({
    description: 'Also list archived files (Owner and Manager).',
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Archived must be true or false.' })
  archived?: boolean;
}

/** The text fields of the multipart upload, beside the `file` part (T-2461). */
export class CreateVendorFileDto {
  @ApiProperty({ enum: VENDOR_DOC_REQUEST_KINDS })
  @IsIn(VENDOR_DOC_REQUEST_KINDS, {
    message: 'Choose what kind of document it is.',
  })
  kind: VendorDocRequestKind;

  @ApiProperty({ maxLength: VENDOR_FILE_TITLE_MAX })
  @Transform(trim)
  @IsString({ message: 'Enter a title for the document.' })
  @IsNotEmpty({ message: 'Enter a title for the document.' })
  @MaxLength(VENDOR_FILE_TITLE_MAX, {
    message: `Keep the title to ${VENDOR_FILE_TITLE_MAX} characters.`,
  })
  title: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: VENDOR_FILE_NOTE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString({ message: 'Enter the note as text.' })
  @MaxLength(VENDOR_FILE_NOTE_MAX, {
    message: `Keep the note to ${VENDOR_FILE_NOTE_MAX} characters.`,
  })
  note?: string | null;

  /** `YYYY-MM-DD`; missing or empty means the paper does not expire. */
  @OptionalDay('expiry date', '2027-03-31')
  expiresOn?: string | null;
}
