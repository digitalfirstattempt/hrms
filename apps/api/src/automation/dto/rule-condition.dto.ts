import {
  AUTOMATION_FIELDS,
  AUTOMATION_OPS,
  type AutomationField,
  type AutomationOp,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsString,
} from 'class-validator';

/** One condition of a rule (T-871). Which fields and values an event allows is the service's check, with a sentence. */
export class RuleConditionDto {
  @ApiProperty({ enum: AUTOMATION_FIELDS })
  @IsIn(AUTOMATION_FIELDS, { message: 'Choose what the condition looks at.' })
  field: AutomationField;

  @ApiProperty({ enum: AUTOMATION_OPS })
  @IsIn(AUTOMATION_OPS, { message: 'Choose how the condition compares.' })
  op: AutomationOp;

  @ApiProperty({ type: [String] })
  @IsArray({ message: 'Choose at least one value.' })
  @ArrayMinSize(1, { message: 'Choose at least one value.' })
  @ArrayMaxSize(20, { message: 'Choose at most 20 values.' })
  @IsString({ each: true, message: 'Choose values from the list.' })
  values: string[];
}
