import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import {
  MAX_ANSWERS,
  PrescreenAnswerDto,
} from '../../prescreening/dto/prescreen-answer.dto.js';

/**
 * Puts one of the vendor's own candidates forward for one of its assigned requirements (T-881,
 * D-180). `answers` are the requirement's pre-screening answers (D-161); the vendor, owner and
 * stage are never sent.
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
}
