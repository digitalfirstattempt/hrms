import { PickType } from '@nestjs/swagger';
import { ReportQuery } from '../../reports/dto/report.query.js';

/** The window of the channel performance: `from` and `to` as in a report (D-046). */
export class LeadChannelsQuery extends PickType(ReportQuery, [
  'from',
  'to',
] as const) {}
