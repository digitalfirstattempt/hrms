import { MAX_PRESCREEN_QUESTIONS, PRESCREEN_ANSWER_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, IsUUID, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export const MAX_ANSWERS = MAX_PRESCREEN_QUESTIONS;

/** One answer in `POST /submissions`. Yes or no is `YES` or `NO`; a blank answer means not answered. */
export class PrescreenAnswerDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Answer one of the requirement’s questions.' })
  questionId: string;

  @ApiProperty({ example: 'YES', maxLength: PRESCREEN_ANSWER_MAX })
  @Transform(trim)
  @IsString()
  @MaxLength(PRESCREEN_ANSWER_MAX)
  answer: string;
}
