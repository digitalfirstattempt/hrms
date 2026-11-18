import { WORKLOAD_LEVELS, type WorkloadLevel } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One recruiter's load today (T-844, F-111). */
export class RecruiterWorkloadRow {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  teamLead: string | null;

  /** Open jobs (not on hold, closed or archived) the recruiter is assigned to, within the caller's scope. */
  @ApiProperty()
  openJobs: number;

  /** Their live candidates still moving: every stage but Joined and Dropped, within the caller's scope. */
  @ApiProperty()
  activeCandidates: number;

  /** The open jobs this person is meant to work at once: their own capacity, else the agency's. */
  @ApiProperty()
  capacity: number;

  /** Their own capacity, or null when they use the agency's (T-2070). */
  @ApiProperty({ type: Number, nullable: true })
  ownCapacity: number | null;

  /** Open jobs as a percentage of their capacity, one decimal. */
  @ApiProperty({ type: Number })
  loadPercent: number;

  @ApiProperty({ enum: WORKLOAD_LEVELS })
  level: WorkloadLevel;
}

/** `GET /reports/workload`: one page of recruiters by name, and the totals over every match. */
export class RecruiterWorkloadResponse {
  /** The agency's capacity (`reports.recruiterJobCapacity`), used by everyone without their own. */
  @ApiProperty()
  capacity: number;

  @ApiProperty({ type: String, format: 'date-time' })
  generatedAt: string;

  @ApiProperty({ type: [RecruiterWorkloadRow] })
  items: RecruiterWorkloadRow[];

  /** Recruiters that match the search, not only this page. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Recruiters over capacity, across every match. */
  @ApiProperty()
  overCapacity: number;

  /** Open jobs of the matching recruiters, across every match. */
  @ApiProperty()
  openJobs: number;

  /** Active candidates of the matching recruiters, across every match. */
  @ApiProperty()
  activeCandidates: number;

  /** Open jobs in the caller's scope that nobody is assigned to; null for a Team Lead, whose scope is only jobs their team is on. */
  @ApiProperty({ type: Number, nullable: true })
  unassignedJobs: number | null;
}
