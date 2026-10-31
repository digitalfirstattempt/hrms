import { ApiProperty } from '@nestjs/swagger';

/** A recruiter the caller may compare. */
export class CompareRecruiterOption {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  teamLead: string | null;
}

/** `GET /reports/compare/people`: one page of the recruiters the caller may compare. */
export class CompareRecruiterPage {
  @ApiProperty({ type: [CompareRecruiterOption] })
  items: CompareRecruiterOption[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/**
 * One recruiter's month. The four counts are the Recruiter report's row for the same days, under the
 * caller's data scope; the targets are the ones set for the month (0 = none set).
 */
export class RecruiterComparisonRow {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  teamLead: string | null;

  @ApiProperty()
  submissions: number;

  @ApiProperty()
  interviews: number;

  @ApiProperty()
  selections: number;

  @ApiProperty()
  joinings: number;

  /** Joinings as a percentage of submissions, one decimal; null when there were no submissions. */
  @ApiProperty({ type: Number, nullable: true })
  successPercent: number | null;

  @ApiProperty()
  submissionsTarget: number;

  @ApiProperty()
  joiningsTarget: number;

  /** Submissions as a percentage of the submissions target, one decimal; null when no target is set. */
  @ApiProperty({ type: Number, nullable: true })
  submissionsTargetPercent: number | null;

  /** Joinings as a percentage of the joinings target, one decimal; null when no target is set. */
  @ApiProperty({ type: Number, nullable: true })
  joiningsTargetPercent: number | null;
}

/** `GET /reports/compare`: the chosen recruiters side by side, in the order they were asked for. */
export class RecruiterComparisonResponse {
  @ApiProperty({ example: '2026-10' })
  month: string;

  /** First and last India day of the month, inclusive: the window of the Recruiter report for it. */
  @ApiProperty({ type: String, format: 'date' })
  from: string;

  @ApiProperty({ type: String, format: 'date' })
  to: string;

  @ApiProperty({ type: String, format: 'date-time' })
  generatedAt: string;

  @ApiProperty({ type: [RecruiterComparisonRow] })
  items: RecruiterComparisonRow[];
}
