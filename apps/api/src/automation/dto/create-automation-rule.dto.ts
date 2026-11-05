import {
  AUTOMATION_ACTIONS_MAX,
  AUTOMATION_CONDITIONS_MAX,
  AUTOMATION_EVENTS,
  AUTOMATION_NAME_MAX,
  type AutomationEvent,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { trim } from '../../common/text.js';
import { RuleActionDto } from './rule-action.dto.js';
import { RuleConditionDto } from './rule-condition.dto.js';

/** `POST /automation-rules` (T-871, F-138). Owner only. */
export class CreateAutomationRuleDto {
  @ApiProperty({ maxLength: AUTOMATION_NAME_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a name for the rule.' })
  @MaxLength(AUTOMATION_NAME_MAX, {
    message: `Keep the name to ${AUTOMATION_NAME_MAX} characters.`,
  })
  name: string;

  @ApiProperty({ enum: AUTOMATION_EVENTS })
  @IsIn(AUTOMATION_EVENTS, { message: 'Choose when the rule runs.' })
  event: AutomationEvent;

  @ApiProperty({ type: [RuleConditionDto] })
  @IsArray()
  @ArrayMaxSize(AUTOMATION_CONDITIONS_MAX, {
    message: `Use at most ${AUTOMATION_CONDITIONS_MAX} conditions.`,
  })
  @ValidateNested({ each: true })
  @Type(() => RuleConditionDto)
  conditions: RuleConditionDto[];

  @ApiProperty({ type: [RuleActionDto] })
  @IsArray({ message: 'Add at least one action.' })
  @ArrayMinSize(1, { message: 'Add at least one action.' })
  @ArrayMaxSize(AUTOMATION_ACTIONS_MAX, {
    message: `Use at most ${AUTOMATION_ACTIONS_MAX} actions.`,
  })
  @ValidateNested({ each: true })
  @Type(() => RuleActionDto)
  actions: RuleActionDto[];
}
