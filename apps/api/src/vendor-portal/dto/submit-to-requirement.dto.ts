import {
  CLIENT_CUSTOM_FIELD_ANSWER_MAX,
  type CustomFieldValue,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsObject,
  IsOptional,
  IsUUID,
  ValidateBy,
  ValidateNested,
} from 'class-validator';
import {
  MAX_ANSWERS,
  PrescreenAnswerDto,
} from '../../prescreening/dto/prescreen-answer.dto.js';
import {
  CLIENT_FIELD_ANSWERS_MESSAGE,
  isClientFieldAnswerMap,
} from '../../submissions/dto/create-submission.dto.js';

/**
 * Puts one of the vendor's own candidates forward for one of its assigned requirements (T-881,
 * D-180). `answers` are the requirement's pre-screening answers (D-161); the vendor, owner and
 * stage are never sent. `customFields` fills the agency's required-at-submission fields on the
 * candidate (T-2406, D-22406); `clientFieldAnswers` are the answers to the client's own
 * submission fields (T-2457a, D-22502).
 */
export class SubmitToRequirementDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, { message: 'Choose one of your available requirements.' })
  requirementId: string;

  @ApiPropertyOptional({ type: [PrescreenAnswerDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ANSWERS)
  @ValidateNested({ each: true })
  @Type(() => PrescreenAnswerDto)
  answers?: PrescreenAnswerDto[];

  /**
   * Values for the agency's required-at-submission custom fields (T-2406, D-22406), field id to value, written on the
   * candidate before the submission is checked. An id that is not one of those fields is a 400 naming
   * `customFields.<id>`.
   */
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      oneOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'array', items: { type: 'string' } },
      ],
      nullable: true,
    },
  })
  @IsOptional()
  @IsObject({ message: 'Custom fields must be an object.' })
  customFields?: Record<string, CustomFieldValue | null>;

  /**
   * Answers to the job's client's own submission fields (T-2457a, D-22502), keyed by field id. A missing required one is
   * 400 `CLIENT_FIELDS_MISSING`; answers to archived or unknown fields are ignored. Blank text is no answer.
   */
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      type: 'string',
      maxLength: CLIENT_CUSTOM_FIELD_ANSWER_MAX,
    },
    description: 'Field id to answer text.',
  })
  @IsOptional()
  @ValidateBy(
    {
      name: 'isClientFieldAnswerMap',
      validator: { validate: isClientFieldAnswerMap },
    },
    { message: CLIENT_FIELD_ANSWERS_MESSAGE },
  )
  clientFieldAnswers?: Record<string, string>;
}
