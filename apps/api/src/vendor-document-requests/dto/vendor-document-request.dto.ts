import {
  VENDOR_DOC_REQUEST_COMMENT_MAX,
  VENDOR_DOC_REQUEST_KINDS,
  VENDOR_DOC_REQUEST_LABEL_MAX,
  VENDOR_DOC_REQUEST_STATUSES,
  type VendorDocRequestKind,
  type VendorDocRequestStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';

const COMMENT_TOO_LONG = `A comment can be at most ${VENDOR_DOC_REQUEST_COMMENT_MAX} characters.`;

/** Asking a vendor for a document (T-877, D-333). `label` names an OTHER request and is ignored for the rest. */
export class CreateVendorDocRequestDto {
  @ApiProperty({ enum: VENDOR_DOC_REQUEST_KINDS })
  @IsIn(VENDOR_DOC_REQUEST_KINDS, { message: 'Choose a document type.' })
  kind: VendorDocRequestKind;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: VENDOR_DOC_REQUEST_LABEL_MAX,
    description: 'Required for kind OTHER.',
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(VENDOR_DOC_REQUEST_LABEL_MAX, {
    message: `The document name can be at most ${VENDOR_DOC_REQUEST_LABEL_MAX} characters.`,
  })
  label?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: VENDOR_DOC_REQUEST_COMMENT_MAX,
    description: 'What the vendor should send. The vendor reads it.',
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(VENDOR_DOC_REQUEST_COMMENT_MAX, { message: COMMENT_TOO_LONG })
  comment?: string | null;
}

/** A comment the vendor reads: required when it is the whole point (a comment, a correction). */
export class VendorDocRequestCommentDto {
  @ApiProperty({ maxLength: VENDOR_DOC_REQUEST_COMMENT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Write a comment the vendor can act on.' })
  @MaxLength(VENDOR_DOC_REQUEST_COMMENT_MAX, { message: COMMENT_TOO_LONG })
  comment: string;
}

/** Accepting or cancelling: the comment is optional. */
export class VendorDocRequestOptionalCommentDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: VENDOR_DOC_REQUEST_COMMENT_MAX,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(VENDOR_DOC_REQUEST_COMMENT_MAX, { message: COMMENT_TOO_LONG })
  comment?: string | null;
}

/** The vendor's own list (portal) and the staff list for one vendor. */
export class ListVendorDocRequestsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: VENDOR_DOC_REQUEST_STATUSES })
  @IsOptional()
  @IsIn(VENDOR_DOC_REQUEST_STATUSES, { message: 'Choose a valid status.' })
  status?: VendorDocRequestStatus;
}

/** The staff history of one vendor, optionally of one request. */
export class VendorDocRequestHistoryQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid request.' })
  requestId?: string;
}
