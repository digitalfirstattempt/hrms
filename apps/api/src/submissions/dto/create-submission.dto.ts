import { MAX_PRESCREEN_QUESTIONS } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { PrescreenAnswerDto } from '../../prescreening/dto/prescreen-answer.dto.js';

/** `POST /submissions`: put a candidate forward for a requirement. It starts at Interested. */
export class CreateSubmissionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate.' })
  candidateId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a requirement.' })
  requirementId: string;

  /** Answers to the requirement's pre-screening questions (T-888). Required for the mandatory ones. */
  @ApiPropertyOptional({ type: [PrescreenAnswerDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PRESCREEN_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => PrescreenAnswerDto)
  answers?: PrescreenAnswerDto[];
}
