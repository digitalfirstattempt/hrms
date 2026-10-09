import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The author or reviewer of a feedback. */
export class FeedbackPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A daily feedback in the list, and the body of create and review. */
export class FeedbackResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Business day in Asia/Kolkata, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  date: string;

  @ApiProperty()
  body: string;

  @ApiProperty({ type: FeedbackPerson })
  author: FeedbackPerson;

  @ApiProperty({ type: String, nullable: true })
  reply: string | null;

  @ApiProperty({ type: FeedbackPerson, nullable: true })
  reviewedBy: FeedbackPerson | null;

  /** Null while it waits for review. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  reviewedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class FeedbackPage implements Page<FeedbackResponse> {
  @ApiProperty({ type: [FeedbackResponse] })
  items: FeedbackResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
