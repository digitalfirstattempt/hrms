import {
  CANDIDATE_FIELD_HIDEABLE_ROLES,
  CANDIDATE_FIELD_TYPES,
  type CandidateFieldHideableRole,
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

  /** Roles that do not see this field; only the Owner is told (everyone else gets `[]`: a hidden field is not listed at all). */
  @ApiProperty({
    enum: CANDIDATE_FIELD_HIDEABLE_ROLES,
    enumName: 'CandidateFieldHideableRole',
    isArray: true,
  })
  hiddenFromRoles: CandidateFieldHideableRole[];

  @ApiProperty()
  requiredAtSubmission: boolean;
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
