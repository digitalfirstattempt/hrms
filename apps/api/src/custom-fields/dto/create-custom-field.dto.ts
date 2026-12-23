import {
  CUSTOM_FIELD_ENTITIES,
  type CustomFieldEntity,
  CUSTOM_FIELD_HIDEABLE_ROLES,
  type CustomFieldHideableRole,
  CUSTOM_FIELD_HINT_MAX,
  CUSTOM_FIELD_LABEL_MAX,
  CUSTOM_FIELD_OPTION_MAX,
  CUSTOM_FIELD_OPTIONS_MAX,
  CUSTOM_FIELD_TYPES,
  type CustomFieldType,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((v: unknown) => (typeof v === 'string' ? v.trim() : v))
    : value;

/** `POST /custom-fields` (T-845, F-112, T-2419). Owner only. */
export class CreateCustomFieldDto {
  /** The record kind the field belongs to. Fixed once created. */
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES, enumName: 'CustomFieldEntity' })
  @IsIn(CUSTOM_FIELD_ENTITIES, { message: 'Choose what the field is for.' })
  entity: CustomFieldEntity;

  /** What the form and the candidate sheet call it, e.g. "Preferred shift". Unique among live fields, ignoring case. */
  @ApiProperty({ maxLength: CUSTOM_FIELD_LABEL_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a name for the field.' })
  @MaxLength(CUSTOM_FIELD_LABEL_MAX, {
    message: `Keep the name to ${CUSTOM_FIELD_LABEL_MAX} characters.`,
  })
  label: string;

  /** Fixed once created, because stored values depend on it. */
  @ApiProperty({ enum: CUSTOM_FIELD_TYPES, enumName: 'CustomFieldType' })
  @IsIn(CUSTOM_FIELD_TYPES, { message: 'Choose a field type.' })
  type: CustomFieldType;

  /** The choices of a `SELECT` field (1 to 25, each unique ignoring case); none for any other type. */
  @ApiPropertyOptional({
    type: [String],
    maxItems: CUSTOM_FIELD_OPTIONS_MAX,
  })
  @Transform(trimEach)
  @IsOptional()
  @IsArray({ message: 'Options must be a list.' })
  @ArrayMaxSize(CUSTOM_FIELD_OPTIONS_MAX, {
    message: `Give at most ${CUSTOM_FIELD_OPTIONS_MAX} options.`,
  })
  @IsString({ each: true, message: 'Each option must be text.' })
  @IsNotEmpty({ each: true, message: 'An option cannot be empty.' })
  @MaxLength(CUSTOM_FIELD_OPTION_MAX, {
    each: true,
    message: `Keep each option to ${CUSTOM_FIELD_OPTION_MAX} characters.`,
  })
  options?: string[];

  /** A short line under the input on the candidate form. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CUSTOM_FIELD_HINT_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CUSTOM_FIELD_HINT_MAX, {
    message: `Keep the hint to ${CUSTOM_FIELD_HINT_MAX} characters.`,
  })
  hint?: string | null;

  /** Roles that neither see nor fill in this field. Not allowed on a field that is required at submission. */
  @ApiPropertyOptional({
    enum: CUSTOM_FIELD_HIDEABLE_ROLES,
    enumName: 'CustomFieldHideableRole',
    isArray: true,
  })
  @IsOptional()
  @IsArray({ message: 'Hidden roles must be a list.' })
  @ArrayUnique({ message: 'List each role once.' })
  @IsIn(CUSTOM_FIELD_HIDEABLE_ROLES, {
    each: true,
    message: 'Choose Manager, Team Lead or Recruiter.',
  })
  hiddenFromRoles?: CustomFieldHideableRole[];

  /** The record cannot be saved without a value. Not allowed with `hiddenFromRoles`. */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @IsBoolean({ message: 'Required must be yes or no.' })
  required?: boolean;

  /** Candidate fields only: a candidate cannot be submitted to a job until this field has a value. */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @IsBoolean({ message: 'Required at submission must be yes or no.' })
  requiredAtSubmission?: boolean;

  /**
   * Candidate fields only: the public apply form and the vendor portal's submit form ask this field (T-2511, D-22511).
   * Off unless sent. Leaving it blank never blocks an application, even on a required field.
   */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @IsBoolean({ message: 'Ask on application forms must be yes or no.' })
  askOnApplicationForms?: boolean;
}
