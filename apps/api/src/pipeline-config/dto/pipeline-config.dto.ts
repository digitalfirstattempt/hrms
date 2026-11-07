import {
  PIPELINE_CHECKS,
  PIPELINE_STAGE_LABEL_MAX,
  STAGES,
  type PipelineCheck,
  type Stage,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `PUT /pipeline-config/:stage` (T-836, F-103): the whole rule of one stage. Owner only. */
export class UpdatePipelineStageDto {
  /** The agency's name for the stage; null or empty = the default name. */
  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: PIPELINE_STAGE_LABEL_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(PIPELINE_STAGE_LABEL_MAX, {
    message: `Keep the name to ${PIPELINE_STAGE_LABEL_MAX} characters.`,
  })
  label: string | null;

  @ApiProperty()
  @IsBoolean({ message: 'Say whether the stage is on.' })
  enabled: boolean;

  /** Stages a candidate may come from; empty = any. */
  @ApiProperty({ enum: STAGES, isArray: true })
  @IsArray()
  @ArrayUnique({ message: 'List each stage once.' })
  @IsIn(STAGES, { each: true, message: 'Choose valid stages.' })
  allowedFrom: Stage[];

  @ApiProperty({ enum: PIPELINE_CHECKS, isArray: true })
  @IsArray()
  @ArrayUnique({ message: 'List each check once.' })
  @IsIn(PIPELINE_CHECKS, { each: true, message: 'Choose valid checks.' })
  requiredChecks: PipelineCheck[];
}
