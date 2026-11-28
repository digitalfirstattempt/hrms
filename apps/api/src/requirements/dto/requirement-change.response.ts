import {
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_STATUSES,
  type Page,
  type RequirementPriority,
  type RequirementStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { AssigneeSummary } from './requirement.response.js';

/**
 * One row of a requirement's change log (T-460, D-067): an edit that changed its status,
 * openings, priority, fee, replacement days or JD file (T-2151b). Every pair is filled; a field that did not change is the same on
 * both sides. Only the Owner and Managers read it (REQUIREMENT_HISTORY_ROLES, D-1730): it carries fee values, so a Team Lead does not.
 */
export class RequirementChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: REQUIREMENT_STATUSES })
  fromStatus: RequirementStatus;

  @ApiProperty({ enum: REQUIREMENT_STATUSES })
  toStatus: RequirementStatus;

  @ApiProperty()
  fromOpenings: number;

  @ApiProperty()
  toOpenings: number;

  @ApiProperty({ enum: REQUIREMENT_PRIORITIES })
  fromPriority: RequirementPriority;

  @ApiProperty({ enum: REQUIREMENT_PRIORITIES })
  toPriority: RequirementPriority;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      "Fee in paise before the edit; null means the client's fee applied.",
  })
  fromFeePaise: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      "Fee in paise after the edit; null means the client's fee applies.",
  })
  toFeePaise: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Replacement days before the edit (T-1746). Null = none set; a row that did not record them has null on both sides.',
  })
  fromReplacementDays: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Replacement days after the edit (T-1746).',
  })
  toReplacementDays: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The JD file name before the change (T-2151b). Null = no file; a row that is not a JD file change has null on both sides.',
  })
  fromJdFileName: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The JD file name after the change (T-2151b). Null = removed, or not a JD file change.',
  })
  toJdFileName: string | null;

  @ApiProperty({
    type: [String],
    description:
      'Ids of the custom fields whose value changed (T-2422). Ids only, never the values.',
  })
  customFieldIds: string[];

  @ApiProperty({ type: AssigneeSummary })
  changedBy: AssigneeSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class RequirementChangePage implements Page<RequirementChangeResponse> {
  @ApiProperty({ type: [RequirementChangeResponse] })
  items: RequirementChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
