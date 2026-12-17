import {
  EARNING_COMPONENT_ACTIONS,
  type EarningComponentAction,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  PayComponentChangeActor,
  PayComponentFieldsResponse,
} from '../../common/pay-component/pay-component.response.js';

/** A component's fields as an audit row kept them (D-083). */
export class EarningFieldsResponse extends PayComponentFieldsResponse {
  /** The version's first day, `YYYY-MM-DD`; null on rows written before versions existed. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  effectiveFrom: string | null;
}

export class EarningChangeActor extends PayComponentChangeActor {}

/**
 * One row of the earning components' change log, newest first (D-083). `from` is null on
 * CREATED; on ARCHIVED `from` and `to` are the same fields.
 */
export class EarningComponentChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: EARNING_COMPONENT_ACTIONS })
  action: EarningComponentAction;

  @ApiProperty({ type: EarningFieldsResponse, nullable: true })
  from: EarningFieldsResponse | null;

  @ApiProperty({ type: EarningFieldsResponse })
  to: EarningFieldsResponse;

  @ApiProperty({ type: EarningChangeActor })
  changedBy: EarningChangeActor;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class EarningComponentChangePage implements Page<EarningComponentChangeResponse> {
  @ApiProperty({ type: [EarningComponentChangeResponse] })
  items: EarningComponentChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
