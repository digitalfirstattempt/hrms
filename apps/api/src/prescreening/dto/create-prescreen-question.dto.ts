import {
  PRESCREEN_NUMBER_MAX,
  PRESCREEN_QUESTION_TYPES,
  PRESCREEN_SCORE_MAX,
  PRESCREEN_TEXT_MAX,
  type PrescreenQuestionType,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** Optional, but `null` fails: for required columns that have a default. */
const unlessUndefined = ValidateIf(
  (_: object, value: unknown) => value !== undefined,
);

/**
 * `POST /requirements/:id/prescreen-questions`. No defaults here: an edit reuses these rules
 * through `PartialType`, and a default would overwrite a field the edit left out. The service
 * fills `mandatory`, `knockout` and `score` on create.
 */
export class CreatePrescreenQuestionDto {
  @ApiProperty({ example: 'Can you work night shifts?' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the question.' })
  @MaxLength(PRESCREEN_TEXT_MAX)
  text: string;

  @ApiProperty({ enum: PRESCREEN_QUESTION_TYPES })
  @IsIn(PRESCREEN_QUESTION_TYPES, { message: 'Choose how it is answered.' })
  type: PrescreenQuestionType;

  /** The recruiter must answer it before a candidate is put forward. */
  @ApiPropertyOptional({ default: false })
  @unlessUndefined
  @IsBoolean()
  mandatory?: boolean;

  /** A candidate who does not meet the criterion is refused. Needs `mandatory` and a criterion. */
  @ApiPropertyOptional({ default: false })
  @unlessUndefined
  @IsBoolean()
  knockout?: boolean;

  /** Yes or no questions: the answer that passes. */
  @ApiPropertyOptional({ nullable: true, type: Boolean })
  @IsOptional()
  @IsBoolean()
  expectedYes?: boolean | null;

  /** Number questions: the lowest answer that passes. */
  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    minimum: 0,
    maximum: PRESCREEN_NUMBER_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'The minimum must be a whole number.' })
  @Min(0)
  @Max(PRESCREEN_NUMBER_MAX)
  minNumber?: number | null;

  /** Points earned when the criterion is met. */
  @ApiPropertyOptional({ minimum: 0, maximum: PRESCREEN_SCORE_MAX, default: 0 })
  @unlessUndefined
  @IsInt({ message: 'The score must be a whole number.' })
  @Min(0)
  @Max(PRESCREEN_SCORE_MAX)
  score?: number;
}
