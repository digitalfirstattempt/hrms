import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { RequirementClientSummary } from './requirement.response.js';

/** Vacancies (openings) by state; `filled + open + onHold + cancelled` is `openings` (D-195). */
export class VacancyCountsResponse {
  /** Requirements counted. */
  @ApiProperty()
  jobs: number;

  @ApiProperty()
  openings: number;

  @ApiProperty()
  open: number;

  @ApiProperty()
  filled: number;

  @ApiProperty()
  onHold: number;

  @ApiProperty()
  cancelled: number;
}

/** One client's vacancies. */
export class VacancyClientRow extends VacancyCountsResponse {
  @ApiProperty({ type: RequirementClientSummary })
  client: RequirementClientSummary;
}

/** A page of clients with their vacancies, and the totals of every client in scope, whatever the page shows. */
export class VacancyInventoryPage implements Page<VacancyClientRow> {
  @ApiProperty({ type: [VacancyClientRow] })
  items: VacancyClientRow[];

  /** Clients with at least one requirement in scope. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: VacancyCountsResponse })
  totals: VacancyCountsResponse;
}
