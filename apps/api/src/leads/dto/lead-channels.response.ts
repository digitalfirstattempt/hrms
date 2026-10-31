import { LEAD_SOURCES, type LeadSource } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The counts of one sourcing channel over the window. */
export class LeadChannelCounts {
  /** Leads added in the window. */
  @ApiProperty({ type: 'integer' })
  leads: number;

  /** Leads converted into candidates in the window. */
  @ApiProperty({ type: 'integer' })
  candidates: number;

  /** Submissions created in the window for candidates that came from these leads. */
  @ApiProperty({ type: 'integer' })
  submissions: number;

  /** Joinings dated in the window, counted as the Reports page counts them (D-095). */
  @ApiProperty({ type: 'integer' })
  joinings: number;

  /** Joinings over submissions as on Reports, one decimal; `null` when there were no submissions. */
  @ApiProperty({ type: Number, nullable: true })
  successPercent: number | null;
}

export class LeadChannelRow extends LeadChannelCounts {
  @ApiProperty({ enum: LEAD_SOURCES })
  source: LeadSource;
}

/** `GET /leads/channels`: one row per source in `LEAD_SOURCES` order, and the totals over all of them. */
export class LeadChannelsResponse {
  @ApiProperty({ type: String, format: 'date' })
  from: string;

  @ApiProperty({ type: String, format: 'date' })
  to: string;

  @ApiProperty({ type: [LeadChannelRow] })
  items: LeadChannelRow[];

  @ApiProperty({ type: LeadChannelCounts })
  totals: LeadChannelCounts;
}
