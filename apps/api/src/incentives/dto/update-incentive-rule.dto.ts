import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateIncentiveRuleDto } from './create-incentive-rule.dto.js';

/**
 * `PATCH /incentive-rules/:id`: send only what changes. The type, who it is for and the first
 * month never change (archive the rule and add another); an edit affects incentives raised after
 * it, never one already raised. `null` on `clientId` clears the client.
 */
export class UpdateIncentiveRuleDto extends PartialType(
  OmitType(CreateIncentiveRuleDto, [
    'roleScope',
    'kind',
    'activeFrom',
  ] as const),
  { skipNullProperties: false },
) {
  /** Pause or resume the rule; a paused rule raises nothing. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Active must be true or false.' })
  active?: boolean;
}
