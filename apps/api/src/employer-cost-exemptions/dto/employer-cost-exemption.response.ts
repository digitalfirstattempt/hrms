import { type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class EmployerCostExemptionPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One person exempt from one employer cost (T-1100, D-1101). */
export class EmployerCostExemptionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: EmployerCostExemptionPerson })
  user: EmployerCostExemptionPerson;

  @ApiProperty()
  componentName: string;

  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class EmployerCostExemptionPage implements Page<EmployerCostExemptionResponse> {
  @ApiProperty({ type: [EmployerCostExemptionResponse] })
  items: EmployerCostExemptionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
