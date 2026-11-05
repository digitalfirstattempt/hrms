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

  @ApiProperty({ type: MergeMergedBy })
  mergedBy: MergeMergedBy;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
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
