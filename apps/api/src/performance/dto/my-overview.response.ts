import { CONVERSION_VERDICTS, STAGES } from '@fa/shared';
import type { ConversionVerdict, FunnelStage, Stage } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One step of the funnel: how many of the month's submissions reached the stage. */
export class FunnelStepResponse {
  @ApiProperty({ enum: STAGES })
  stage: FunnelStage;

  @ApiProperty()
  reached: number;
}

/** One step to the next: the person's conversion against the team's, and the rule's verdict. */
export class ConversionResponse {
  @ApiProperty({ enum: STAGES })
  from: Stage;

  @ApiProperty({ enum: STAGES })
  to: Stage;

  /** Percent of the person's submissions that reached `from` and went on to `to`, one decimal; null when none reached `from`. */
  @ApiProperty({ type: Number, nullable: true })
  ownPercent: number | null;

  /** The same for the team, pooled; null when there are fewer colleagues than the rule needs or none reached `from`. */
  @ApiProperty({ type: Number, nullable: true })
  teamPercent: number | null;

  @ApiProperty({ enum: CONVERSION_VERDICTS })
  verdict: ConversionVerdict;
}

/** One India day of activity. */
export class ActivityDayResponse {
  @ApiProperty({ type: String, example: '2026-10-14' })
  day: string;

  /** Stage moves the person wrote that day (a new submission is its first move). */
  @ApiProperty()
  moves: number;
}

export class ActivityResponse {
  /** Every day of the month, in order. */
  @ApiProperty({ type: [ActivityDayResponse] })
  days: ActivityDayResponse[];

  @ApiProperty()
  total: number;
}

/** The signed-in person's own month: nobody else's names or numbers. */
export class MyOverviewResponse {
  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  /** Submissions created in the month: the same count as the leaderboard (`monthScores`). */
  @ApiProperty()
  submissions: number;

  /** Submissions at Joined now whose joining date is in the month (D-095): the same count as the leaderboard. */
  @ApiProperty()
  joinings: number;

  /** How many colleagues (same role, same line manager, the caller left out) the team figures are pooled over. */
  @ApiProperty()
  teamSize: number;

  /** Of the submissions created in the month, how many reached each stage. The first step is `submissions`. */
  @ApiProperty({ type: [FunnelStepResponse] })
  funnel: FunnelStepResponse[];

  /** Of the submissions created in the month, how many are Dropped now. */
  @ApiProperty()
  dropped: number;

  @ApiProperty({ type: [ConversionResponse] })
  conversions: ConversionResponse[];

  @ApiProperty({ type: ActivityResponse })
  activity: ActivityResponse;
}
