import { TEAM_REPORT_PERIODS, type TeamReportPeriod } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class AssistantStatusResponse {
  /** False when no `ANTHROPIC_API_KEY` is set: the assistant cannot answer and sends nothing out. */
  @ApiProperty()
  enabled: boolean;
}

export class AssistantReplyResponse {
  @ApiProperty()
  answer: string;

  /** The lookups the assistant ran to answer, in order (a name can repeat). Shown so the user sees where a number came from. */
  @ApiProperty({ type: [String] })
  lookups: string[];
}

export class JobDescriptionDraftResponse {
  /** Plain text for the description field. Not saved: the person edits it and saves the requirement. */
  @ApiProperty()
  description: string;
}

export class SuggestionsResponse {
  /** The India day these were written for, `YYYY-MM-DD`. They are kept for that day. */
  @ApiProperty()
  day: string;

  @ApiProperty({ format: 'date-time' })
  generatedAt: string;

  /** Up to five short sentences, most urgent first. Empty when nothing needs attention. */
  @ApiProperty({ type: [String] })
  items: string[];
}

export class TeamReportResponse {
  @ApiProperty({ enum: TEAM_REPORT_PERIODS })
  period: TeamReportPeriod;

  /** The first and last day the report counts, `YYYY-MM-DD`, India time. */
  @ApiProperty()
  from: string;

  @ApiProperty()
  to: string;

  /** Plain text. Not saved. */
  @ApiProperty()
  report: string;
}
