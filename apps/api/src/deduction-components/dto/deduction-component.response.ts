import { DEDUCTION_KINDS, type DeductionKind, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A payroll deduction component (T-505, D-077). */
export class DeductionComponentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: DEDUCTION_KINDS })
  kind: DeductionKind;

  /** Basis points for PERCENT_OF_GROSS (1250 = 12.5%), paise for FLAT_PAISE. */
  @ApiProperty()
  value: number;

  /** Monthly ceiling in paise on a percentage, or null for none. */
  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;

  /** Yearly ceiling in paise per person (1 April to 31 March), or null for none (T-753, D-079). */
  @ApiProperty({ type: Number, nullable: true })
  yearlyCapPaise: number | null;

  /** Only active components are taken off the next payslips. */
  @ApiProperty()
  active: boolean;

  /** Order on the payslip, lowest first. */
  @ApiProperty()
  sortOrder: number;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class DeductionComponentPage implements Page<DeductionComponentResponse> {
  @ApiProperty({ type: [DeductionComponentResponse] })
  items: DeductionComponentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
