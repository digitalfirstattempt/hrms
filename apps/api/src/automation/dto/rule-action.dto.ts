import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_DUE_DAYS_MAX,
  AUTOMATION_TEXT_MAX,
  type AutomationActionType,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** One action of a rule (T-871). `userId` is who is told, who gets the task or who approves; `text` is the message, the title or the question. */
export class RuleActionDto {
  @ApiProperty({ enum: AUTOMATION_ACTION_TYPES })
  @IsIn(AUTOMATION_ACTION_TYPES, { message: 'Choose what the action does.' })
  type: AutomationActionType;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a person for the action.' })
  userId: string;

  @ApiProperty({ maxLength: AUTOMATION_TEXT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the text of the action.' })
  @MaxLength(AUTOMATION_TEXT_MAX, {
    message: `Keep the text to ${AUTOMATION_TEXT_MAX} characters.`,
  })
  text: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Days after the event a created task is due. Tasks only.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the days as a whole number.' })
  @Min(0, { message: 'Enter 0 or more days.' })
  @Max(AUTOMATION_DUE_DAYS_MAX, {
    message: `Enter at most ${AUTOMATION_DUE_DAYS_MAX} days.`,
  })
  dueInDays?: number | null;
}
