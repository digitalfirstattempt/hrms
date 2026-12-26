import {
  CLIENT_CUSTOM_FIELD_ANSWER_MAX,
  CLIENT_CUSTOM_FIELDS_MAX,
} from '@fa/shared';
import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsObject,
  IsOptional,
  ValidateBy,
  ValidateNested,
} from 'class-validator';
import { CreateCandidateDto } from '../../candidates/dto/create-candidate.dto.js';
import { isClientFieldAnswerMap } from './create-submission.dto.js';

const ANSWERS_MESSAGE = `Send the client's field answers as text by field, at most ${CLIENT_CUSTOM_FIELDS_MAX}, each up to ${CLIENT_CUSTOM_FIELD_ANSWER_MAX} characters.`;

/** The candidate's own details on the client form (`CLIENT_FORM_DETAILS`, T-2540), checked as on the candidate's profile. */
export class ClientFormDetailsDto extends PartialType(
  PickType(CreateCandidateDto, [
    'email',
    'education',
    'experienceMonths',
    'dateOfBirth',
  ] as const),
) {}

/**
 * `PATCH /submissions/:id/client-answers` (T-2465): the whole client form again, as on `POST /submissions` (T-2457). It
 * replaces the stored answers; a field left out or blank is no answer, so a required one is a 400.
 */
export class UpdateClientAnswersDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'string',
      maxLength: CLIENT_CUSTOM_FIELD_ANSWER_MAX,
    },
    description: 'Field id to answer text.',
  })
  // Also refuses a missing or null map: the check needs an object.
  @ValidateBy(
    {
      name: 'isClientFieldAnswerMap',
      validator: { validate: isClientFieldAnswerMap },
    },
    { message: ANSWERS_MESSAGE },
  )
  clientFieldAnswers: Record<string, string>;

  /**
   * The candidate's details that were still blank (T-2540, D-22533). They go on the candidate's profile; a detail the
   * candidate already has is never changed from here.
   */
  @ApiPropertyOptional({ type: ClientFormDetailsDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ClientFormDetailsDto)
  candidateDetails?: ClientFormDetailsDto;
}
