import { TEAM_REPORT_PERIODS, type TeamReportPeriod } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

/** Which window the team report covers. Who it covers is the caller's data scope, never an input. */
export class TeamReportDto {
  @ApiProperty({ enum: TEAM_REPORT_PERIODS })
  @IsIn(TEAM_REPORT_PERIODS, { message: 'Choose this week or this month.' })
  period: TeamReportPeriod;
}
