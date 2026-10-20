import { PAY_COMPONENT_KINDS, type PayComponentKind } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The fields of a deduction or earning component, as the API returns them (T-505, T-750, D-083). */
export class PayComponentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: PAY_COMPONENT_KINDS })
  kind: PayComponentKind;

  /** Basis points for PERCENT_OF_GROSS (1250 = 12.5%), paise for FLAT_PAISE. */
  @ApiProperty()
  value: number;

  /** Monthly ceiling in paise on a percentage, or null for none. */
  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;

  /** Only active components are applied to the next payslips. */
  @ApiProperty()
  active: boolean;

  /** Order on the payslip, lowest first. */
  @ApiProperty()
  sortOrder: number;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

/** Who made a change, on a change-log row. */
export class PayComponentChangeActor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A component's fields as an audit row kept them. */
export class PayComponentFieldsResponse {
  @ApiProperty()
  name: string;

  @ApiProperty({ enum: PAY_COMPONENT_KINDS })
  kind: PayComponentKind;

  @ApiProperty()
  value: number;

  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  sortOrder: number;
}
