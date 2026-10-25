import {
  DEDUCTION_COMPONENT_ACTIONS,
  PAY_COMPONENT_KINDS,
  type DeductionComponentAction,
  type Page,
  type PayComponentKind,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class DeductionOverrideRef {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The rate fields of an override, as the audit log keeps them. */
export class DeductionOverrideFieldsResponse {
  @ApiProperty()
  exempt: boolean;

  @ApiProperty({ enum: PAY_COMPONENT_KINDS, nullable: true })
  kind: PayComponentKind | null;

  @ApiProperty({ type: Number, nullable: true })
  value: number | null;

  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;
}

/** One person's exception to one deduction (T-752, D-085). */
export class DeductionOverrideResponse extends DeductionOverrideFieldsResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: DeductionOverrideRef })
  user: DeductionOverrideRef;

  @ApiProperty({ type: DeductionOverrideRef })
  component: DeductionOverrideRef;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class DeductionOverridePage implements Page<DeductionOverrideResponse> {
  @ApiProperty({ type: [DeductionOverrideResponse] })
  items: DeductionOverrideResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One row of the overrides' change log, newest first. `from` is null on CREATED. */
export class DeductionOverrideChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DEDUCTION_COMPONENT_ACTIONS })
  action: DeductionComponentAction;

  @ApiProperty({ type: DeductionOverrideRef })
  user: DeductionOverrideRef;

  @ApiProperty({ type: DeductionOverrideRef })
  component: DeductionOverrideRef;

  @ApiProperty({ type: DeductionOverrideFieldsResponse, nullable: true })
  from: DeductionOverrideFieldsResponse | null;

  @ApiProperty({ type: DeductionOverrideFieldsResponse })
  to: DeductionOverrideFieldsResponse;

  @ApiProperty({ type: DeductionOverrideRef })
  changedBy: DeductionOverrideRef;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DeductionOverrideChangePage implements Page<DeductionOverrideChangeResponse> {
  @ApiProperty({ type: [DeductionOverrideChangeResponse] })
  items: DeductionOverrideChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
