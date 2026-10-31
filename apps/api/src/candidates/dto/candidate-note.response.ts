import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** Who wrote a note. */
export class CandidateNoteAuthor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One dated note on a candidate (T-793, F-030). */
export class CandidateNoteResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  body: string;

  @ApiProperty({ type: CandidateNoteAuthor })
  author: CandidateNoteAuthor;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class CandidateNotePage implements Page<CandidateNoteResponse> {
  @ApiProperty({ type: [CandidateNoteResponse] })
  items: CandidateNoteResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
