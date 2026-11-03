import { PickType } from '@nestjs/swagger';
import { ReportQuery } from './report.query.js';

/** `GET /reports/dropouts` (T-842, F-109): the report window only, `from` and `to` as every report has them. */
export class DropoutsQuery extends PickType(ReportQuery, [
  'from',
  'to',
] as const) {}
