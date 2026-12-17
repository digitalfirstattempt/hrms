import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PayComponentResponse } from '../../common/pay-component/pay-component.response.js';

/** A payroll earning component (T-750, D-083). */
export class EarningComponentResponse extends PayComponentResponse {
  /** First day this version is in force, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  effectiveFrom: string;

  /** 1 for the first version of a component. */
  @ApiProperty()
  version: number;

  /** Groups the versions of one component. */
  @ApiProperty({ format: 'uuid' })
  seriesId: string;

  /** True for the version in force today (the latest one that has started). */
  @ApiProperty()
  inForce: boolean;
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
