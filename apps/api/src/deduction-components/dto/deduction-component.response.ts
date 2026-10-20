import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PayComponentResponse } from '../../common/pay-component/pay-component.response.js';

/** A payroll deduction component (T-505, D-077). */
export class DeductionComponentResponse extends PayComponentResponse {
  /** Yearly ceiling in paise per person (1 April to 31 March), or null for none (T-753, D-079). */
  @ApiProperty({ type: Number, nullable: true })
  yearlyCapPaise: number | null;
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
