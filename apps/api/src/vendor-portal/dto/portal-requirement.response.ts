import {
  PRESCREEN_QUESTION_TYPES,
  type Page,
  type PrescreenQuestionType,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PaginationQuery } from '../../common/pagination.query.js';

/** A pre-screening question as a vendor sees it: the text, the type and whether it is required. Never the answer key or points (T-881, D-181). */
export class PortalQuestion {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  text: string;

  @ApiProperty({ enum: PRESCREEN_QUESTION_TYPES })
  type: PrescreenQuestionType;

  @ApiProperty()
  mandatory: boolean;
}

/**
 * A requirement shared with the signed-in vendor (T-705, D-051). User decision: a vendor sees the
 * job title, the location, the job text and the questions to answer, and **nothing else** — no client, code, fee, priority,
 * openings, status, owner, assignees or submissions.
 */
export class PortalRequirementResponse {
  /** The requirement's id, used for its detail and JD download. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  /** The job text (the JD), as plain text with line breaks; null when none was written. */
  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  /** The live pre-screening questions to answer when the candidate is put forward (T-881, D-181). */
  @ApiProperty({ type: [PortalQuestion] })
  prescreenQuestions: PortalQuestion[];
}

export class PortalRequirementPage implements Page<PortalRequirementResponse> {
  @ApiProperty({ type: [PortalRequirementResponse] })
  items: PortalRequirementResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/**
 * `q` matches the job title or location. Only open, not archived requirements shared with the
 * signed-in vendor are listed, newest first.
 */
export class ListPortalRequirementsQuery extends PaginationQuery {}
