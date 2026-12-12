import {
  CUSTOM_STAGE_LABEL_MAX,
  CUSTOM_STAGES_MAX,
  STAGES,
  type Stage,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** `PATCH /pipeline-config/custom-stages/:id` (T-2456): a new name. Unique among the kind's live stages, ignoring case. */
export class RenameCustomStageDto {
  @ApiProperty({ maxLength: CUSTOM_STAGE_LABEL_MAX })
  @Transform(trim)
  @IsString({ message: 'Enter a name for the stage.' })
  @IsNotEmpty({ message: 'Enter a name for the stage.' })
  @MaxLength(CUSTOM_STAGE_LABEL_MAX, {
    message: `Keep the name to ${CUSTOM_STAGE_LABEL_MAX} characters.`,
  })
  label: string;
}

/** `POST /pipeline-config/custom-stages` (T-2456, D-22456): a new column inside one fixed stage. Owner only. */
export class CreateCustomStageDto extends RenameCustomStageDto {
  /** The fixed stage it belongs to, e.g. Interview scheduled for "Client round 2". */
  @ApiProperty({ enum: STAGES, enumName: 'Stage' })
  @IsIn(STAGES, { message: 'Choose the stage it belongs to.' })
  kind: Stage;
}

/** `POST /pipeline-config/custom-stages/reorder` (T-2456): the new order of one kind's live custom stages. */
export class ReorderCustomStagesDto {
  @ApiProperty({ enum: STAGES, enumName: 'Stage' })
  @IsIn(STAGES, { message: 'Choose the stage it belongs to.' })
  kind: Stage;

  /** Every live custom stage of the kind, each once, first to last. */
  @ApiProperty({ type: [String], format: 'uuid', maxItems: CUSTOM_STAGES_MAX })
  @IsArray({ message: 'Send the stages as a list.' })
  @ArrayMaxSize(CUSTOM_STAGES_MAX, {
    message: `Send at most ${CUSTOM_STAGES_MAX} stages.`,
  })
  @ArrayUnique({ message: 'List each stage once.' })
  @IsUUID('all', { each: true, message: 'Each stage must be an id.' })
  ids: string[];
}
