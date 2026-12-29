import {
  PAYOUT_TERM_KINDS,
  type Page,
  type PayoutTermKind,
  type Role,
  ROLES,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_PAYOUT_SLABS } from '@fa/shared';

/** One tier of a closure-count slab: from `fromJoinings` joinings in a month, every joining pays `amountPaise`. */
export class PayoutSlabTierDto {
  @ApiProperty({ minimum: 1 })
  @IsInt({ message: 'Enter the joining count of the tier.' })
  @Min(1, { message: 'A tier starts at one joining or more.' })
  @Max(10_000, { message: 'A tier cannot start above 10,000 joinings.' })
  fromJoinings: number;

  @ApiProperty({ minimum: 1, description: 'Paise per joining.' })
  @IsInt({ message: 'Enter the amount of the tier in paise.' })
  @Min(1, { message: 'A tier pays more than zero.' })
  @Max(2 ** 31 - 1, { message: 'That amount is too large.' })
  amountPaise: number;
}

/**
 * The payout term of one recruiter or vendor on one requirement (T-1733). Only the field of `kind` is sent;
 * `payoutTermError` (`@fa/shared`) checks the combination.
 */
export class SetPayoutTermDto {
  @ApiProperty({ enum: PAYOUT_TERM_KINDS })
  @IsIn(PAYOUT_TERM_KINDS, { message: 'Choose how this person is paid.' })
  kind: PayoutTermKind;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt({ message: 'Enter the amount in paise.' })
  amountPaise?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt({ message: 'Enter the percent in basis points.' })
  basisPoints?: number | null;

  @ApiPropertyOptional({ type: [PayoutSlabTierDto], nullable: true })
  @IsOptional()
  @IsArray({ message: 'Slabs must be a list of tiers.' })
  @ArrayMaxSize(MAX_PAYOUT_SLABS, {
    message: `A slab can have at most ${MAX_PAYOUT_SLABS} tiers.`,
  })
  @ValidateNested({ each: true })
  @Type(() => PayoutSlabTierDto)
  slabs?: PayoutSlabTierDto[] | null;
}

export const PAYOUT_TERM_TARGETS = ['RECRUITERS', 'VENDORS', 'ALL'] as const;
export type PayoutTermTarget = (typeof PAYOUT_TERM_TARGETS)[number];

/** One term for everyone of a kind on the requirement: "same for all" (Excel FLOW-014, FLOW-015). */
export class SetSamePayoutTermDto extends SetPayoutTermDto {
  @ApiProperty({ enum: PAYOUT_TERM_TARGETS })
  @IsIn(PAYOUT_TERM_TARGETS, {
    message: 'Choose who gets this term: recruiters, vendors or all.',
  })
  applyTo: PayoutTermTarget;
}

export class SamePayoutTermResult {
  @ApiProperty({
    description: 'How many people and vendors now hold the term.',
  })
  updated: number;
}

class PayoutTermPartyUser {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

class PayoutTermPartyVendor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class PayoutSlabTierResponse {
  @ApiProperty()
  fromJoinings: number;

  @ApiProperty()
  amountPaise: number;
}

/** One term against the client fee for one joining (T-2431, CH-04). Owner and Manager only. */
export class PayoutMarginResponse {
  @ApiProperty({ description: 'The client fee for one joining, in paise.' })
  clientFeePaise: number;

  @ApiProperty({
    description:
      'The most the term pays for one joining, in paise (a slab at its richest tier).',
  })
  maxPayoutPaise: number;

  @ApiProperty({
    description: 'Client fee minus the most the term pays; negative is a loss.',
  })
  marginPaise: number;

  @ApiProperty({
    description: 'True when the payout can exceed the client fee.',
  })
  negativeMargin: boolean;
}

/** The client fee the margins are worked out against (T-2431, CH-04). */
export class PayoutClientFeeResponse {
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The client fee for one joining in paise, null when it cannot be worked out yet.',
  })
  clientFeePaise: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Why there is no client fee (no fee agreed, CTC missing); null with a fee.',
  })
  reason: string | null;
}

export class RequirementPayoutTermResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ type: PayoutTermPartyUser, nullable: true })
  user: PayoutTermPartyUser | null;

  @ApiPropertyOptional({ type: PayoutTermPartyVendor, nullable: true })
  vendor: PayoutTermPartyVendor | null;

  @ApiProperty({ enum: PAYOUT_TERM_KINDS })
  kind: PayoutTermKind;

  @ApiProperty({ type: Number, nullable: true })
  amountPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  basisPoints: number | null;

  @ApiProperty({ type: [PayoutSlabTierResponse], nullable: true })
  slabs: PayoutSlabTierResponse[] | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;

  @ApiProperty({
    type: PayoutMarginResponse,
    nullable: true,
    description:
      'The term against the client fee (T-2431). Null for anyone but the Owner and a Manager, and when the client fee cannot be worked out.',
  })
  margin: PayoutMarginResponse | null;
}

/** The most vendors without a term one read lists (T-2124). */
export const MAX_UNSET_VENDORS = 100;
/** The most recruiters without a term one read lists (T-2140); twice the most people a job takes (`MAX_ASSIGNEES`). */
export const MAX_UNSET_RECRUITERS = 100;

export class RequirementPayoutTermPage implements Page<RequirementPayoutTermResponse> {
  @ApiProperty({ type: [RequirementPayoutTermResponse] })
  items: RequirementPayoutTermResponse[];

  @ApiProperty({
    type: [PayoutTermPartyUser],
    description: `People assigned to the job that have no term yet, by name, at most ${MAX_UNSET_RECRUITERS} (T-2140). Owner and Manager only; empty for everyone else.`,
  })
  unsetRecruiters: PayoutTermPartyUser[];

  @ApiProperty({
    type: [PayoutTermPartyVendor],
    description: `Vendors the job is shared with that have no term yet, by name, at most ${MAX_UNSET_VENDORS} (T-2124). Owner and Manager only; empty for everyone else.`,
  })
  unsetVendors: PayoutTermPartyVendor[];

  @ApiProperty({
    description:
      'How many vendors the job is shared with, with a term or not (T-2140). Owner and Manager only; 0 for everyone else.',
  })
  vendorCount: number;

  @ApiProperty({
    type: PayoutClientFeeResponse,
    nullable: true,
    description:
      'The client fee the margins compare with (T-2431, CH-04). Owner and Manager only; null for everyone else, so client revenue stays private.',
  })
  clientFee: PayoutClientFeeResponse | null;

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** A term as it stood before or after one change (no margin, no client fee: history never carries client revenue). */
export class PayoutTermValueResponse {
  @ApiProperty({ enum: PAYOUT_TERM_KINDS })
  kind: PayoutTermKind;

  @ApiProperty({ type: Number, nullable: true })
  amountPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  basisPoints: number | null;

  @ApiProperty({ type: [PayoutSlabTierResponse], nullable: true })
  slabs: PayoutSlabTierResponse[] | null;
}

/** One set, change or clear of a recruiter's or vendor's term on a requirement. */
export class RequirementPayoutTermChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    type: PayoutTermPartyUser,
    nullable: true,
    description: 'The recruiter the term is for; null for a vendor term.',
  })
  user: PayoutTermPartyUser | null;

  @ApiProperty({
    type: PayoutTermPartyVendor,
    nullable: true,
    description:
      'The vendor the term is for; null for a recruiter term. Owner and Manager only.',
  })
  vendor: PayoutTermPartyVendor | null;

  @ApiProperty({
    type: PayoutTermValueResponse,
    nullable: true,
    description: 'The term before; null on a first set.',
  })
  from: PayoutTermValueResponse | null;

  @ApiProperty({
    type: PayoutTermValueResponse,
    nullable: true,
    description: 'The term after; null when it was cleared.',
  })
  to: PayoutTermValueResponse | null;

  @ApiProperty({ type: PayoutTermPartyUser })
  changedBy: PayoutTermPartyUser;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class RequirementPayoutTermChangePage implements Page<RequirementPayoutTermChangeResponse> {
  @ApiProperty({ type: [RequirementPayoutTermChangeResponse] })
  items: RequirementPayoutTermChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
