import {
  EARNING_COMPONENT_ACTIONS,
  EARNING_KINDS,
  type EarningComponentAction,
  type EarningKind,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A component's fields as an audit row kept them (D-083). */
export class EarningFieldsResponse {
  @ApiProperty()
  name: string;

  @ApiProperty({ enum: EARNING_KINDS })
  kind: EarningKind;

  @ApiProperty()
  value: number;

  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  sortOrder: number;
}

export class EarningChangeActor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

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
