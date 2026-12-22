import {
  TEAM_REPORT_PERIODS,
  WRITER_SOURCES,
  type TeamReportPeriod,
  type WriterSource,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class AssistantStatusResponse {
  /** False when no `ANTHROPIC_API_KEY` is set or the agency has AI off: the assistant cannot answer and sends nothing out. */
  @ApiProperty()
  enabled: boolean;

  /** True when the agency's Owner has not turned AI on (`assistant.aiEnabled`, T-1922, D-2030), with a key on the server or not (T-2508). */
  @ApiProperty()
  aiOff: boolean;
}

export class JobDescriptionStatusResponse {
  /** True when the AI writes the drafts for this agency; false means the template does (T-1910, D-1910). */
  @ApiProperty()
  enabled: boolean;

  /** True when the agency's own switch is off; false with `enabled` false means the server has no AI key (T-2508). */
  @ApiProperty()
  aiOff: boolean;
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

  /** Who wrote it: the AI service, or fixed rules over the same counts when AI is off for the agency (T-1910, D-1910). */
  @ApiProperty({ enum: WRITER_SOURCES })
  source: WriterSource;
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

  /** Who wrote it: the AI service, or fixed rules over the same counts when AI is off for the agency (T-1910, D-1910). */
  @ApiProperty({ enum: WRITER_SOURCES })
  source: WriterSource;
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

  /** Who wrote it: the AI service, or fixed rules over the same counts when AI is off for the agency (T-1910, D-1910). */
  @ApiProperty({ enum: WRITER_SOURCES })
  source: WriterSource;
}
