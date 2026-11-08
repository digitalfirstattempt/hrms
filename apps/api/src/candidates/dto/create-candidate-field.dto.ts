import {
  CANDIDATE_FIELD_HIDEABLE_ROLES,
  type CandidateFieldHideableRole,
  CANDIDATE_FIELD_HINT_MAX,
  CANDIDATE_FIELD_LABEL_MAX,
  CANDIDATE_FIELD_OPTION_MAX,
  CANDIDATE_FIELD_OPTIONS_MAX,
  CANDIDATE_FIELD_TYPES,
  type CandidateFieldType,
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

/** `POST /candidate-fields` (T-845, F-112). Owner only. */
export class CreateCandidateFieldDto {
  /** What the form and the candidate sheet call it, e.g. "Preferred shift". Unique among live fields, ignoring case. */
  @ApiProperty({ maxLength: CANDIDATE_FIELD_LABEL_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a name for the field.' })
  @MaxLength(CANDIDATE_FIELD_LABEL_MAX, {
    message: `Keep the name to ${CANDIDATE_FIELD_LABEL_MAX} characters.`,
  })
  label: string;

  /** Fixed once created, because stored values depend on it. */
  @ApiProperty({ enum: CANDIDATE_FIELD_TYPES, enumName: 'CandidateFieldType' })
  @IsIn(CANDIDATE_FIELD_TYPES, { message: 'Choose a field type.' })
  type: CandidateFieldType;

  /** The choices of a `SELECT` field (1 to 25, each unique ignoring case); none for any other type. */
  @ApiPropertyOptional({
    type: [String],
    maxItems: CANDIDATE_FIELD_OPTIONS_MAX,
  })
  @Transform(trimEach)
  @IsOptional()
  @IsArray({ message: 'Options must be a list.' })
  @ArrayMaxSize(CANDIDATE_FIELD_OPTIONS_MAX, {
    message: `Give at most ${CANDIDATE_FIELD_OPTIONS_MAX} options.`,
  })
  @IsString({ each: true, message: 'Each option must be text.' })
  @IsNotEmpty({ each: true, message: 'An option cannot be empty.' })
  @MaxLength(CANDIDATE_FIELD_OPTION_MAX, {
    each: true,
    message: `Keep each option to ${CANDIDATE_FIELD_OPTION_MAX} characters.`,
  })
  options?: string[];

  /** A short line under the input on the candidate form. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CANDIDATE_FIELD_HINT_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CANDIDATE_FIELD_HINT_MAX, {
    message: `Keep the hint to ${CANDIDATE_FIELD_HINT_MAX} characters.`,
  })
  hint?: string | null;

  /** Roles that neither see nor fill in this field. Not allowed on a field that is required at submission. */
  @ApiPropertyOptional({
    enum: CANDIDATE_FIELD_HIDEABLE_ROLES,
    enumName: 'CandidateFieldHideableRole',
    isArray: true,
  })
  @IsOptional()
  @IsArray({ message: 'Hidden roles must be a list.' })
  @ArrayUnique({ message: 'List each role once.' })
  @IsIn(CANDIDATE_FIELD_HIDEABLE_ROLES, {
    each: true,
    message: 'Choose Manager, Team Lead or Recruiter.',
  })
  hiddenFromRoles?: CandidateFieldHideableRole[];

  /** A candidate cannot be submitted to a job until this field has a value. */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @IsBoolean({ message: 'Required at submission must be yes or no.' })
  requiredAtSubmission?: boolean;
}
