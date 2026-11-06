import {
  VENDOR_VISIBILITY_MODES,
  VENDOR_VISIBILITY_TIERS,
  type Page,
  type VendorVisibilityMode,
  type VendorVisibilityTier,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The Owner's rule, as the `vendorVisibility.*` settings hold it (T-883, D-360). */
export class VendorVisibilityRule {
  @ApiProperty()
  enabled: boolean;

  @ApiProperty()
  headStartHours: number;

  @ApiProperty()
  minSuccessPercent: number;

  @ApiProperty()
  minSupplied: number;
}

/** One vendor of the ranking: its numbers from the performance page and its tier. Staff only; never in the portal. */
export class VendorRankingRow {
  @ApiProperty({
    minimum: 1,
    description: 'Position by success rate over the whole list.',
  })
  rank: number;

  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  supplied: number;

  @ApiProperty()
  placed: number;

  @ApiProperty({ type: Number, nullable: true })
  successPercent: number | null;

  @ApiProperty({ enum: VENDOR_VISIBILITY_TIERS })
  tier: VendorVisibilityTier;
}

export class VendorRankingPage implements Page<VendorRankingRow> {
  @ApiProperty({ type: [VendorRankingRow] })
  items: VendorRankingRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: VendorVisibilityRule })
  rule: VendorVisibilityRule;
}

/** An override in force: `vendorId` null = the whole job. */
export class VisibilityOverrideRow {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  vendorId: string | null;

  @ApiProperty({ type: Number, nullable: true })
  vendorCode: number | null;

  @ApiProperty({ type: String, nullable: true })
  vendorName: string | null;

  @ApiProperty({ enum: VENDOR_VISIBILITY_MODES })
  mode: VendorVisibilityMode;

  @ApiProperty()
  reason: string;

  @ApiProperty()
  setByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  setAt: string;
}

/** What decides who sees one job now: the rule, the publication time and the overrides (T-883, D-360, D-361). */
export class JobVisibilityResponse implements Page<VisibilityOverrideRow> {
  @ApiProperty({ format: 'uuid' })
  requirementId: string;

  @ApiProperty()
  published: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  publishedAt: string | null;

  @ApiProperty({ type: VendorVisibilityRule })
  rule: VendorVisibilityRule;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When standard vendors see the job: publication plus the head start. Null while the rule is off or the job is not published.',
  })
  standardFromAt: string | null;

  @ApiProperty({ type: VisibilityOverrideRow, nullable: true })
  jobOverride: VisibilityOverrideRow | null;

  @ApiProperty({
    type: [VisibilityOverrideRow],
    description: 'Vendor overrides of this page.',
  })
  items: VisibilityOverrideRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
