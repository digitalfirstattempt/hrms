import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PayComponentResponse } from '../../common/pay-component/pay-component.response.js';

/** A payroll employer contribution component (T-754, D-084). */
export class EmployerContributionComponentResponse extends PayComponentResponse {}

export class EmployerContributionComponentPage implements Page<EmployerContributionComponentResponse> {
  @ApiProperty({ type: [EmployerContributionComponentResponse] })
  items: EmployerContributionComponentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
