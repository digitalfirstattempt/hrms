import {
  CLIENT_CUSTOM_FIELD_EDIT_ACTIONS,
  CLIENT_CUSTOM_FIELD_LABEL_MAX,
  CLIENT_CUSTOM_FIELD_OPTION_MAX,
  CLIENT_CUSTOM_FIELD_OPTIONS_MAX,
  CLIENT_CUSTOM_FIELD_TYPES,
  CLIENT_CUSTOM_FIELDS_MAX,
  type ClientCustomFieldEditAction,
  type ClientCustomFieldType,
  type Page,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';
import { ClientManager } from './client.response.js';

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((v: unknown) => (typeof v === 'string' ? v.trim() : v))
    : value;

/** Highest form position a field may take. */
export const CLIENT_CUSTOM_FIELD_POSITION_MAX = 1000;

/** `POST /clients/:clientId/custom-submission-fields` (T-2457, D-22457): one extra question for this client. */
export class CreateClientCustomFieldDto {
  /** What the form calls it, e.g. "Willing to work night shifts". Unique among the client's live fields, ignoring case. */
  @ApiProperty({ maxLength: CLIENT_CUSTOM_FIELD_LABEL_MAX })
  @Transform(trim)
  @IsString({ message: 'Enter a name for the field.' })
  @IsNotEmpty({ message: 'Enter a name for the field.' })
  @MaxLength(CLIENT_CUSTOM_FIELD_LABEL_MAX, {
    message: `Keep the name to ${CLIENT_CUSTOM_FIELD_LABEL_MAX} characters.`,
  })
  label: string;

  @ApiProperty({
    enum: CLIENT_CUSTOM_FIELD_TYPES,
    enumName: 'ClientCustomFieldType',
  })
  @IsIn(CLIENT_CUSTOM_FIELD_TYPES, { message: 'Choose a field type.' })
  type: ClientCustomFieldType;

  /** The choices of a CHOICE field (at least one); ignored and stored empty for any other type. */
  @ApiPropertyOptional({
    type: [String],
    maxItems: CLIENT_CUSTOM_FIELD_OPTIONS_MAX,
  })
  @Transform(trimEach)
  @IsOptional()
  @IsArray({ message: 'Options must be a list.' })
  @ArrayMaxSize(CLIENT_CUSTOM_FIELD_OPTIONS_MAX, {
    message: `Give at most ${CLIENT_CUSTOM_FIELD_OPTIONS_MAX} options.`,
  })
  @ArrayUnique({ message: 'List each option once.' })
  @IsString({ each: true, message: 'Each option must be text.' })
  @IsNotEmpty({ each: true, message: 'An option cannot be empty.' })
  @MaxLength(CLIENT_CUSTOM_FIELD_OPTION_MAX, {
    each: true,
    message: `Keep each option to ${CLIENT_CUSTOM_FIELD_OPTION_MAX} characters.`,
  })
  options?: string[];

  /** A candidate cannot be put forward to this client without an answer. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Say whether the field is required.' })
  required?: boolean;

  /** Order on the form, lowest first; left out = after the last one. */
  @ApiPropertyOptional({
    minimum: 0,
    maximum: CLIENT_CUSTOM_FIELD_POSITION_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'The position must be a whole number.' })
  @Min(0, { message: 'The position cannot be below 0.' })
  @Max(CLIENT_CUSTOM_FIELD_POSITION_MAX, {
    message: `The position cannot be above ${CLIENT_CUSTOM_FIELD_POSITION_MAX}.`,
  })
  position?: number;

  /** Why, for the edit log. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(500, { message: 'Keep the reason under 500 characters.' })
  reason?: string | null;
}

/** `PATCH .../custom-submission-fields/:id`: any of the create fields; a left-out field stays as it is. */
export class UpdateClientCustomFieldDto extends PartialType(
  CreateClientCustomFieldDto,
  { skipNullProperties: false },
) {}

/** `POST .../custom-submission-fields/:id/archive`: removes the field from the form; answers already given stay. */
export class ArchiveClientCustomFieldDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(500, { message: 'Keep the reason under 500 characters.' })
  reason?: string | null;
}

/** One of a client's own submission fields. */
export class ClientCustomFieldResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty({
    enum: CLIENT_CUSTOM_FIELD_TYPES,
    enumName: 'ClientCustomFieldType',
  })
  type: ClientCustomFieldType;

  /** The choices of a CHOICE field; empty for the other types. */
  @ApiProperty({ type: [String] })
  options: string[];

  @ApiProperty()
  required: boolean;

  @ApiProperty()
  position: number;
}

/** A client's live fields in form order; at most `CLIENT_CUSTOM_FIELDS_MAX`, so never paged. */
export class ClientCustomFieldList {
  @ApiProperty({
    type: [ClientCustomFieldResponse],
    maxItems: CLIENT_CUSTOM_FIELDS_MAX,
  })
  items: ClientCustomFieldResponse[];
}

/** The field as it was before or after one edit. */
export class ClientCustomFieldSnapshot {
  @ApiProperty()
  label: string;

  @ApiProperty({
    enum: CLIENT_CUSTOM_FIELD_TYPES,
    enumName: 'ClientCustomFieldType',
  })
  type: ClientCustomFieldType;

  @ApiProperty({ type: [String] })
  options: string[];

  @ApiProperty()
  required: boolean;

  @ApiProperty()
  position: number;
}

/** One add, change or removal of a client field, with before and after (T-2457). */
export class ClientCustomFieldEditResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  fieldId: string;

  @ApiProperty({
    enum: CLIENT_CUSTOM_FIELD_EDIT_ACTIONS,
    enumName: 'ClientCustomFieldEditAction',
  })
  action: ClientCustomFieldEditAction;

  /** Null on an add. */
  @ApiProperty({ type: ClientCustomFieldSnapshot, nullable: true })
  before: ClientCustomFieldSnapshot | null;

  @ApiProperty({ type: ClientCustomFieldSnapshot, nullable: true })
  after: ClientCustomFieldSnapshot | null;

  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ClientCustomFieldEditPage implements Page<ClientCustomFieldEditResponse> {
  @ApiProperty({ type: [ClientCustomFieldEditResponse] })
  items: ClientCustomFieldEditResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
