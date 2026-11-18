import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A candidate named in a merge. */
export class MergeCandidateBrief {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: 'Human code number, shown as CAND-0001.' })
  code: number;

  @ApiProperty()
  name: string;
}

/** Who merged the records. */
export class MergeMergedBy {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** How many rows of each kind move (or moved) to the surviving record. */
export class MergeCounts {
  @ApiProperty() submissions: number;
  @ApiProperty() notes: number;
  @ApiProperty() contacts: number;
  @ApiProperty() consentEvents: number;
  @ApiProperty() privacyRequests: number;
  @ApiProperty() tasks: number;
  @ApiProperty() vendorTickets: number;
  @ApiProperty() leads: number;
  @ApiProperty() jobApplications: number;
}

export class MergePreviewResponse {
  @ApiProperty({ type: MergeCandidateBrief })
  survivor: MergeCandidateBrief;

  @ApiProperty({ type: MergeCandidateBrief })
  loser: MergeCandidateBrief;

  @ApiProperty({ type: MergeCounts })
  counts: MergeCounts;

  @ApiProperty({
    description:
      "The survivor takes the duplicate's vendor because it has none.",
  })
  adoptsVendor: boolean;

  @ApiProperty({
    type: 'integer',
    description:
      'How many custom field values the survivor takes from the duplicate because it has none of its own (T-845).',
  })
  adoptsCustomFields: number;

  @ApiProperty({
    type: [String],
    description:
      'Sentences for what stops the merge. Empty when it can go ahead.',
  })
  blockers: string[];
}

export class CandidateMergeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: MergeCandidateBrief })
  survivor: MergeCandidateBrief;

  @ApiProperty({ type: MergeCandidateBrief })
  loser: MergeCandidateBrief;

  @ApiProperty()
  reason: string;

  @ApiProperty({ type: MergeCounts })
  counts: MergeCounts;

  @ApiProperty()
  adoptedVendor: boolean;

  /** How many custom field values the survivor took from the duplicate (T-845). */
  @ApiProperty({ type: 'integer' })
  adoptedCustomFields: number;

  @ApiProperty({ type: MergeMergedBy })
  mergedBy: MergeMergedBy;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When the Owner undid this merge (T-996); null while it stands.',
  })
  undoneAt: string | null;

  @ApiProperty({ type: MergeMergedBy, nullable: true })
  undoneBy: MergeMergedBy | null;

  @ApiProperty({ type: String, nullable: true })
  undoneReason: string | null;
}

export class CandidateMergePage implements Page<CandidateMergeResponse> {
  @ApiProperty({ type: [CandidateMergeResponse] })
  items: CandidateMergeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
