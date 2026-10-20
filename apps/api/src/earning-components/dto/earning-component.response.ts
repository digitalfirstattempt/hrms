import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PayComponentResponse } from '../../common/pay-component/pay-component.response.js';

/** A payroll earning component (T-750, D-083). */
export class EarningComponentResponse extends PayComponentResponse {}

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
