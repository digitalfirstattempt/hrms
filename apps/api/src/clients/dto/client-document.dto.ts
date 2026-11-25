import {
  CLIENT_DOCUMENT_KINDS,
  CLIENT_DOCUMENT_LABEL_MAX,
  type ClientDocumentKind,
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
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim } from '../../common/text.js';

/** Archived documents are left out unless `archived=true` (Owner and Manager only, D-22346). */
export class ListClientDocumentsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: CLIENT_DOCUMENT_KINDS })
  @IsOptional()
  @IsIn(CLIENT_DOCUMENT_KINDS, { message: 'Choose a valid document kind.' })
  kind?: ClientDocumentKind;

  @ApiPropertyOptional({
    description: 'Also list archived documents (Owner and Manager).',
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Archived must be true or false.' })
  archived?: boolean;
}

/** The text fields of the multipart upload, beside the `file` part (T-2346). */
export class CreateClientDocumentDto {
  @ApiProperty({ enum: CLIENT_DOCUMENT_KINDS })
  @IsIn(CLIENT_DOCUMENT_KINDS, {
    message: 'Choose what kind of document it is.',
  })
  kind: ClientDocumentKind;

  @ApiProperty({ maxLength: CLIENT_DOCUMENT_LABEL_MAX })
  @Transform(trim)
  @IsString({ message: 'Enter a name for the document.' })
  @IsNotEmpty({ message: 'Enter a name for the document.' })
  @MaxLength(CLIENT_DOCUMENT_LABEL_MAX, {
    message: `Keep the document name to ${CLIENT_DOCUMENT_LABEL_MAX} characters.`,
  })
  label: string;
}
