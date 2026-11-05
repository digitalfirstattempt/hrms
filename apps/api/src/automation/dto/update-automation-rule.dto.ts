import { PartialType } from '@nestjs/swagger';
import { CreateAutomationRuleDto } from './create-automation-rule.dto.js';

/** `PATCH /automation-rules/:id`: any field; one left out stays as it is. */
export class UpdateAutomationRuleDto extends PartialType(
  CreateAutomationRuleDto,
) {}
