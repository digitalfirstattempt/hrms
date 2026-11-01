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
