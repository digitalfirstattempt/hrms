import {
  CANDIDATE_FIELD_TYPES,
  type CandidateFieldType,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A custom candidate field definition (T-845, F-112). A value is stored under `id` in a candidate's `customFields`. */
export class CandidateFieldResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty({ enum: CANDIDATE_FIELD_TYPES, enumName: 'CandidateFieldType' })
  type: CandidateFieldType;

  /** The choices of a `SELECT` field; empty for any other type. */
  @ApiProperty({ type: [String] })
  options: string[];

  @ApiProperty({ type: String, nullable: true })
  hint: string | null;
}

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
