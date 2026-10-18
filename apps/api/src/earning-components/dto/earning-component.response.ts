import { EARNING_KINDS, type EarningKind, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A payroll earning component (T-750, D-083). */
export class EarningComponentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: EARNING_KINDS })
  kind: EarningKind;

  /** Basis points for PERCENT_OF_GROSS (1250 = 12.5%), paise for FLAT_PAISE. */
  @ApiProperty()
  value: number;

  /** Monthly ceiling in paise on a percentage, or null for none. */
  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;

  /** Only active components are added to the next payslips. */
  @ApiProperty()
  active: boolean;

  /** Order on the payslip, lowest first. */
  @ApiProperty()
  sortOrder: number;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class EarningComponentPage implements Page<EarningComponentResponse> {
  @ApiProperty({ type: [EarningComponentResponse] })
  items: EarningComponentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
