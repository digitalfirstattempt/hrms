import {
  EMPLOYEE_TYPES,
  ROLES,
  TAX_CHANGE_KINDS,
  TAX_REGIMES,
  type EmployeeType,
  type Page,
  type Role,
  type TaxChangeKind,
  type TaxRegime,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class TaxSlabResponse {
  @ApiProperty()
  fromPaise: number;

  @ApiProperty()
  rateBasisPoints: number;
}

/** The rules of one regime, as the Owner entered them and as an audit row keeps them. */
export class TaxRulesResponse {
  @ApiProperty()
  standardDeductionPaise: number;

  @ApiProperty()
  rebateLimitPaise: number;

  @ApiProperty()
  rebateMaxPaise: number;

  @ApiProperty()
  cessBasisPoints: number;

  @ApiProperty({ type: [TaxSlabResponse] })
  slabs: TaxSlabResponse[];
}

/** One regime's rules. Until the Owner enters them, `configured` is false, the amounts 0 and `slabs` empty: nobody on it has TDS. */
export class TaxRegimeResponse extends TaxRulesResponse {
  @ApiProperty({ enum: TAX_REGIMES })
  regime: TaxRegime;

  @ApiProperty()
  configured: boolean;
}

export class TaxConfigResponse {
  @ApiProperty({ type: [TaxRegimeResponse] })
  regimes: TaxRegimeResponse[];
}

/** One person and the regime their salary is taxed under. */
export class TaxPersonResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiProperty({ enum: EMPLOYEE_TYPES })
  employeeType: EmployeeType;

  @ApiProperty({ enum: TAX_REGIMES })
  taxRegime: TaxRegime;
}

export class TaxPersonPage implements Page<TaxPersonResponse> {
  @ApiProperty({ type: [TaxPersonResponse] })
  items: TaxPersonResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class TaxChangeRef {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/**
 * One row of the change log, newest first. A CONFIG row has `regime` and the rules before (`null` the first time)
 * and after; a PERSON_REGIME row has `user` and the person's regime before and after.
 */
export class TaxChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: TAX_CHANGE_KINDS })
  kind: TaxChangeKind;

  @ApiProperty({ enum: TAX_REGIMES, nullable: true })
  regime: TaxRegime | null;

  @ApiProperty({ type: TaxChangeRef, nullable: true })
  user: TaxChangeRef | null;

  @ApiProperty({ type: TaxRulesResponse, nullable: true })
  fromRules: TaxRulesResponse | null;

  @ApiProperty({ type: TaxRulesResponse, nullable: true })
  toRules: TaxRulesResponse | null;

  @ApiProperty({ enum: TAX_REGIMES, nullable: true })
  fromRegime: TaxRegime | null;

  @ApiProperty({ enum: TAX_REGIMES, nullable: true })
  toRegime: TaxRegime | null;

  @ApiProperty({ type: TaxChangeRef })
  changedBy: TaxChangeRef;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class TaxChangePage implements Page<TaxChangeResponse> {
  @ApiProperty({ type: [TaxChangeResponse] })
  items: TaxChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
