import {
  INCENTIVE_ROLE_SCOPES,
  INCENTIVE_RULE_KINDS,
  type IncentiveRoleScope,
  type IncentiveRuleKind,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

export class IncentiveSlabResponse {
  @ApiProperty({ type: 'integer' })
  fromJoinings: number;

  @ApiProperty({ type: 'integer' })
  amountPaise: number;
}

export class IncentiveRuleClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One incentive rule (T-783, D-119) as its readers see it. */
export class IncentiveRuleResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: INCENTIVE_ROLE_SCOPES })
  roleScope: IncentiveRoleScope;

  @ApiProperty({ enum: INCENTIVE_RULE_KINDS })
  kind: IncentiveRuleKind;

  /** Flat rule: integer paise per joining; null otherwise. */
  @ApiProperty({ type: Number, nullable: true })
  amountPaise: number | null;

  /** Percent rule: basis points of the fee (1% = 100); null otherwise. */
  @ApiProperty({ type: Number, nullable: true })
  basisPoints: number | null;

  /** Percent rule: paid on the fee the client actually paid (T-2155); false = the fee billed. */
  @ApiProperty()
  onReceipts: boolean;

  /** Slab rule: the tiers, fewest joinings first; empty otherwise. */
  @ApiProperty({ type: () => [IncentiveSlabResponse] })
  slabs: IncentiveSlabResponse[];

  @ApiProperty({ type: () => IncentiveRuleClient, nullable: true })
  client: IncentiveRuleClient | null;

  /** First day of the first month the rule counts, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date', example: '2026-11-01' })
  activeFrom: string;

  @ApiProperty()
  active: boolean;

  /** Who made it. An Owner's rule covers everyone it names; a Manager's only their own chain. */
  @ApiProperty({ type: () => PersonSummary })
  createdBy: PersonSummary;

  /** Whether the caller may edit or archive it: the Owner any, a Manager only their own. */
  @ApiProperty()
  editable: boolean;

  @ApiProperty()
  updatedAt: string;
}

export class IncentiveRulePage implements Page<IncentiveRuleResponse> {
  @ApiProperty({ type: () => [IncentiveRuleResponse] })
  items: IncentiveRuleResponse[];

  @ApiProperty({ type: 'integer' })
  total: number;

  @ApiProperty({ type: 'integer' })
  page: number;

  @ApiProperty({ type: 'integer' })
  pageSize: number;
}
