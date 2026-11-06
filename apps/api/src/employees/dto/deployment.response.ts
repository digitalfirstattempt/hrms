import {
  DEPLOYMENT_STATUSES,
  type DeploymentStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientEscalationClient } from '../../clients/dto/client-escalation.response.js';

export class DeploymentEmployee {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class DeploymentAgreement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;
}

/** An employee placed at a client's site (T-897, F-164, D-270). */
export class DeploymentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: DeploymentEmployee })
  employee: DeploymentEmployee;

  /** The client's id, code number (shown as CLI-0001) and name. */
  @ApiProperty({ type: ClientEscalationClient })
  client: ClientEscalationClient;

  @ApiProperty({ type: DeploymentAgreement, nullable: true })
  agreement: DeploymentAgreement | null;

  @ApiProperty()
  site: string;

  @ApiProperty({ type: String, nullable: true })
  branch: string | null;

  @ApiProperty({ type: String, nullable: true })
  department: string | null;

  @ApiProperty({ type: String, format: 'date' })
  startsOn: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  endsOn: string | null;

  @ApiProperty({ enum: DEPLOYMENT_STATUSES })
  status: DeploymentStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** The day the client confirmed the joining; null until confirmed (T-904). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  joiningConfirmedOn: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class DeploymentPage implements Page<DeploymentResponse> {
  @ApiProperty({ type: [DeploymentResponse] })
  items: DeploymentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
