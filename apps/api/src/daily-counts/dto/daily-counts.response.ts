import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** The four counts of a day or a month. */
export class DailyCountValues {
  @ApiProperty()
  calls: number;

  @ApiProperty()
  lineups: number;

  @ApiProperty()
  interviews: number;

  @ApiProperty()
  selections: number;
}

/** One logged day. */
export class DailyCountDay extends DailyCountValues {
  @ApiProperty({ type: String, example: '2026-10-14' })
  day: string;
}

/** One person's logged days of a month, the month's totals and whether the person can still edit it. */
export class DailyCountMonthResponse {
  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  /** Only the days that were logged, oldest first. */
  @ApiProperty({ type: [DailyCountDay] })
  days: DailyCountDay[];

  @ApiProperty({ type: DailyCountValues })
  totals: DailyCountValues;

  /** The last day the person can edit this month, `YYYY-MM-DD`. After it only the Owner corrects a day. */
  @ApiProperty({ type: String, example: '2026-11-03' })
  editableUntil: string;

  @ApiProperty()
  locked: boolean;
}

/** `GET /daily-counts/people/:userId`: a person's month, read by someone who may see them. */
export class PersonDailyCountsResponse extends DailyCountMonthResponse {
  @ApiProperty({ type: PersonSummary })
  person: PersonSummary;
}
