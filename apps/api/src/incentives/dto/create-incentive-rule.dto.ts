import {
  INCENTIVE_ROLE_SCOPES,
  INCENTIVE_RULE_KINDS,
  INCENTIVE_SLABS_MAX,
  MAX_INCENTIVE_BASIS_POINTS,
  MAX_INCENTIVE_NAME,
  MAX_INCENTIVE_RATE_PAISE,
  MAX_SLAB_JOININGS,
  MONTH_PATTERN,
  type IncentiveRoleScope,
  type IncentiveRuleKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  IsBoolean,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** One tier of a slab rule: from `fromJoinings` joinings in a month, every joining pays `amountPaise`. */
export class IncentiveSlabDto {
  @ApiProperty({ minimum: 1, maximum: MAX_SLAB_JOININGS })
  @IsInt({ message: 'Enter the joinings a tier starts at as a whole number.' })
  @Min(1, { message: 'A tier starts at 1 joining or more.' })
  @Max(MAX_SLAB_JOININGS, { message: 'A tier starts at too many joinings.' })
  fromJoinings: number;

  /** Integer paise paid for each joining of the month once the tier is reached. */
  @ApiProperty({ minimum: 1, maximum: MAX_INCENTIVE_RATE_PAISE })
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'Enter an amount above 0.' })
  @Max(MAX_INCENTIVE_RATE_PAISE, { message: 'The amount is too large.' })
  amountPaise: number;
}

/**
 * `POST /incentive-rules` (T-783, D-119). The Owner's rules cover everyone they name; a Manager's
 * only the people in their own chain. Which values go with which `kind` is checked by
 * `ruleValuesError` (the 400 sentence names what is missing). The creator is the session user.
 */
export class CreateIncentiveRuleDto {
  @ApiProperty({
    maxLength: MAX_INCENTIVE_NAME,
    example: 'Monthly joining bonus',
  })
  @Transform(trim)
  @IsString({ message: 'Enter a name for the rule.' })
  @IsNotEmpty({ message: 'Enter a name for the rule.' })
  @MaxLength(MAX_INCENTIVE_NAME, {
    message: `The name can be at most ${MAX_INCENTIVE_NAME} characters.`,
  })
  name: string;

  @ApiProperty({ enum: INCENTIVE_ROLE_SCOPES })
  @IsIn(INCENTIVE_ROLE_SCOPES, { message: 'Choose who the rule is for.' })
  roleScope: IncentiveRoleScope;

  @ApiProperty({ enum: INCENTIVE_RULE_KINDS })
  @IsIn(INCENTIVE_RULE_KINDS, { message: 'Choose a rule type.' })
  kind: IncentiveRuleKind;

  /** A flat rule: integer paise per joining. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: MAX_INCENTIVE_RATE_PAISE,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'Enter an amount above 0.' })
  @Max(MAX_INCENTIVE_RATE_PAISE, { message: 'The amount is too large.' })
  amountPaise?: number | null;

  /** A percent rule: the share of the fee in basis points (1% = 100). */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: MAX_INCENTIVE_BASIS_POINTS,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the share of the fee in basis points.' })
  @Min(1, { message: 'Enter a share above 0.' })
  @Max(MAX_INCENTIVE_BASIS_POINTS, {
    message: 'The share can be at most 100%.',
  })
  basisPoints?: number | null;

  /** A slab rule: the tiers, fewest joinings first or in any order. */
  @ApiPropertyOptional({
    type: () => [IncentiveSlabDto],
    maxItems: INCENTIVE_SLABS_MAX,
  })
  @IsOptional()
  @IsArray({ message: 'Send the tiers as a list.' })
  @ArrayMaxSize(INCENTIVE_SLABS_MAX, {
    message: `Add at most ${INCENTIVE_SLABS_MAX} tiers.`,
  })
  @ValidateNested({ each: true })
  @Type(() => IncentiveSlabDto)
  slabs?: IncentiveSlabDto[];

  /**
   * A percent rule only (T-2155, D-22155b): pay the share of the fee the client has actually paid, raised once the
   * joining's invoice has nothing outstanding. Default false: the share of the fee billed, raised when the joining matures.
   */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @IsBoolean({ message: 'Paid on receipts must be true or false.' })
  onReceipts?: boolean;

  /** Only this client's joinings count; leave out for every client. */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string | null;

  /** The first month the rule counts, `YYYY-MM`; default this month. Earlier joinings and months are ignored. */
  @ApiPropertyOptional({ example: '2026-11' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Enter the first month as YYYY-MM.' })
  activeFrom?: string;
}
