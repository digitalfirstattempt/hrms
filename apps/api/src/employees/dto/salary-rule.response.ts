import { ApiProperty } from '@nestjs/swagger';
import type { SalaryTargetRule } from '@fa/shared';

/** The Owner's `salary.accountsMayTarget` rule (T-111, D-073). */
export class SalaryRuleResponse {
  @ApiProperty({
    enum: ['all', 'belowManager', 'none'],
    description:
      'Whose salary Accounts may set: everyone, everyone except the Owner and Managers, or no one.',
  })
  accountsMayTarget!: SalaryTargetRule;
}
