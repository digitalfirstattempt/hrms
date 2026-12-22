import { ApiProperty } from '@nestjs/swagger';
import { ADOPTION_MODULES, type AdoptionModule, type Page } from '@fa/shared';
import {
  PlanLimitsResponse,
  PlanUsageFigures,
} from '../../limits/dto/usage.response.js';

export class UsageMonthResponse {
  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty()
  aiCalls: number;

  @ApiProperty()
  apiCalls: number;
}

export class AdoptionRowResponse {
  @ApiProperty({ enum: ADOPTION_MODULES })
  module: AdoptionModule;

  @ApiProperty({ description: 'Records created in the window.' })
  count: number;
}

export class AdoptionResponse {
  @ApiProperty({ description: 'Length of the window in days.' })
  days: number;

  @ApiProperty({ type: [AdoptionRowResponse] })
  modules: AdoptionRowResponse[];

  @ApiProperty({ description: 'Modules with at least one record.' })
  modulesInUse: number;

  @ApiProperty()
  modulesTotal: number;
}

export class UsageTrendModuleResponse {
  @ApiProperty({ enum: ADOPTION_MODULES })
  module: AdoptionModule;

  @ApiProperty({ description: 'Records created in the month.' })
  count: number;
}

/** One month of the yearly trend (T-1600, D-847). */
export class UsageTrendMonthResponse {
  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty({
    description:
      'Live people at the end of the month (today for the current month).',
  })
  seats: number;

  @ApiProperty({ description: 'Modules that created a record in the month.' })
  modulesInUse: number;

  @ApiProperty({ type: [UsageTrendModuleResponse] })
  modules: UsageTrendModuleResponse[];
}

export class PeopleUsageResponse {
  @ApiProperty({ description: 'Live people of the agency (seats used).' })
  seats: number;

  @ApiProperty({ description: 'People seen signed in during the window.' })
  activeInWindow: number;
}

/** One agency's usage analytics (T-829, F-096, D-760). */
export class UsageAnalyticsResponse {
  @ApiProperty({ format: 'uuid' })
  agencyId: string;

  @ApiProperty()
  agencyName: string;

  @ApiProperty({ example: 'AGY-0001' })
  agencyCode: string;

  @ApiProperty({ description: 'Empty when the agency has no subscription.' })
  planCode: string;

  @ApiProperty({ description: 'Empty when the agency has no subscription.' })
  planName: string;

  @ApiProperty({ type: PlanLimitsResponse })
  limits: PlanLimitsResponse;

  @ApiProperty({ type: PlanUsageFigures })
  usage: PlanUsageFigures;

  @ApiProperty({ type: [UsageMonthResponse], description: 'Oldest first.' })
  history: UsageMonthResponse[];

  @ApiProperty({
    type: [UsageTrendMonthResponse],
    description: 'Last twelve months, oldest first.',
  })
  trends: UsageTrendMonthResponse[];

  @ApiProperty({ type: PeopleUsageResponse })
  people: PeopleUsageResponse;

  @ApiProperty({ type: AdoptionResponse })
  adoption: AdoptionResponse;
}

/** A row of the platform's table of agencies. */
export class PlatformUsageRowResponse {
  @ApiProperty({ format: 'uuid' })
  agencyId: string;

  @ApiProperty()
  agencyName: string;

  @ApiProperty({ example: 'AGY-0001' })
  agencyCode: string;

  @ApiProperty()
  planCode: string;

  @ApiProperty({ description: 'Empty when the agency has no subscription.' })
  planName: string;

  @ApiProperty({ type: PlanLimitsResponse })
  limits: PlanLimitsResponse;

  @ApiProperty({ type: PlanUsageFigures })
  usage: PlanUsageFigures;

  @ApiProperty()
  activeInWindow: number;
}

export class PlatformUsagePage implements Page<PlatformUsageRowResponse> {
  @ApiProperty({ type: [PlatformUsageRowResponse] })
  items: PlatformUsageRowResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
