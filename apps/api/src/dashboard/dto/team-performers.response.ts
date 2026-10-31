import { ApiProperty } from '@nestjs/swagger';

/** A recruiter in the team lead's team and their month. */
export class TeamPerformer {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty()
  name: string;

  /** Submissions created in the month. */
  @ApiProperty()
  submissions: number;

  /** Submissions at Joined now whose joining date is in the month (D-095). */
  @ApiProperty()
  joinings: number;

  /** How many other recruiters in the team have the same joinings and submissions. */
  @ApiProperty()
  tiedWith: number;
}

/**
 * `GET /dashboard/team-performers`: the top and the lowest recruiter of the team lead's team this
 * month (T-781, D-114). A side is null when there is nobody to show for it: see `pickPerformers`.
 */
export class TeamPerformersResponse {
  /** The month the numbers are for, `YYYY-MM` (India). */
  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  /** Active recruiters in the team. */
  @ApiProperty()
  teamSize: number;

  @ApiProperty({ type: TeamPerformer, nullable: true })
  top: TeamPerformer | null;

  @ApiProperty({ type: TeamPerformer, nullable: true })
  lowest: TeamPerformer | null;
}
