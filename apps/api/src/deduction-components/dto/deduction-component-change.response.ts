import {
  DEDUCTION_COMPONENT_ACTIONS,
  DEDUCTION_KINDS,
  type DeductionComponentAction,
  type DeductionKind,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A component's fields as an audit row kept them (T-753, D-079). */
export class DeductionFieldsResponse {
  @ApiProperty()
  name: string;

  @ApiProperty({ enum: DEDUCTION_KINDS })
  kind: DeductionKind;

  @ApiProperty()
  value: number;

  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;

  /** Null on rows written before the yearly ceiling existed. */
  @ApiProperty({ type: Number, nullable: true })
  yearlyCapPaise: number | null;

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  sortOrder: number;
}

export class DeductionChangeActor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/**
 * One row of the deduction components' change log, newest first (T-753, D-079). `from` is null on
 * CREATED; on ARCHIVED `from` and `to` are the same fields.
 */
export class DeductionComponentChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DEDUCTION_COMPONENT_ACTIONS })
  action: DeductionComponentAction;

  @ApiProperty({ type: DeductionFieldsResponse, nullable: true })
  from: DeductionFieldsResponse | null;

  @ApiProperty({ type: DeductionFieldsResponse })
  to: DeductionFieldsResponse;

  @ApiProperty({ type: DeductionChangeActor })
  changedBy: DeductionChangeActor;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DeductionComponentChangePage implements Page<DeductionComponentChangeResponse> {
  @ApiProperty({ type: [DeductionComponentChangeResponse] })
  items: DeductionComponentChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
