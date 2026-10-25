import {
  EMPLOYER_CONTRIBUTION_COMPONENT_ACTIONS,
  type EmployerContributionComponentAction,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  PayComponentChangeActor,
  PayComponentFieldsResponse,
} from '../../common/pay-component/pay-component.response.js';

/** A component's fields as an audit row kept them (D-086). */
export class EmployerContributionFieldsResponse extends PayComponentFieldsResponse {}

export class EmployerContributionChangeActor extends PayComponentChangeActor {}

/**
 * One row of the employer contribution components' change log, newest first (D-086). `from` is null on
 * CREATED; on ARCHIVED `from` and `to` are the same fields.
 */
export class EmployerContributionComponentChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: EMPLOYER_CONTRIBUTION_COMPONENT_ACTIONS })
  action: EmployerContributionComponentAction;

  @ApiProperty({ type: EmployerContributionFieldsResponse, nullable: true })
  from: EmployerContributionFieldsResponse | null;

  @ApiProperty({ type: EmployerContributionFieldsResponse })
  to: EmployerContributionFieldsResponse;

  @ApiProperty({ type: EmployerContributionChangeActor })
  changedBy: EmployerContributionChangeActor;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class EmployerContributionComponentChangePage implements Page<EmployerContributionComponentChangeResponse> {
  @ApiProperty({ type: [EmployerContributionComponentChangeResponse] })
  items: EmployerContributionComponentChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
