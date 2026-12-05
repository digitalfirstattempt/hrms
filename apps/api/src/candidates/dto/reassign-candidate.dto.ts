import { ROLES, type Page, type Role } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { CandidateOwnerSummary } from './candidate.response.js';

/** `POST /candidates/:candidateId/reassign` (T-2446, D-22446): the person who owns the candidate from now on. */
export class ReassignCandidateDto {
  @ApiProperty({ format: 'uuid' })
  @IsNotEmpty({ message: 'Choose who takes this candidate.' })
  @IsUUID('all', { message: 'Choose who takes this candidate.' })
  ownerId: string;
}

/** `GET /candidates/:candidateId/reassign-options`: who the caller may hand this candidate to, searched by name (`q`). */
export class ReassignOptionsQuery extends PaginationQuery {}

export class ReassignOption {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

export class ReassignOptionPage implements Page<ReassignOption> {
  @ApiProperty({ type: [ReassignOption] })
  items: ReassignOption[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** The candidate after a reassign: its id and code, and who owns it now. */
export class CandidateReassignResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty({ type: CandidateOwnerSummary })
  owner: CandidateOwnerSummary;
}
