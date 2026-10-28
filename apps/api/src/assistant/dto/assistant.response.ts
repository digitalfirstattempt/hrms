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
