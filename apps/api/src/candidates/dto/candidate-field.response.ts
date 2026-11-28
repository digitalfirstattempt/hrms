import { type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { CustomFieldResponse } from '../../custom-fields/dto/custom-field.response.js';

/**
 * A candidate custom field (T-845, F-112): the `/candidate-fields` alias of `/custom-fields?entity=CANDIDATE` (T-2419,
 * D-22407), kept so the web client keeps its names.
 */
export class CandidateFieldResponse extends CustomFieldResponse {}

export class CandidateFieldPage implements Page<CandidateFieldResponse> {
  @ApiProperty({ type: [CandidateFieldResponse] })
  items: CandidateFieldResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
