import {
  JOB_CAPACITY_MAX,
  JOB_CAPACITY_MIN,
  MAX_PAGE_SIZE,
  WORKLOAD_LEVELS,
  type WorkloadLevel,
} from '@fa/shared';
import type { Page } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { PaginationQuery } from '../../common/pagination.query.js';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

/** The most people one load lookup names: a page of team leads plus a page of recruiters, as the assign picker loads them. */
export const ASSIGNEE_LOAD_MAX = 2 * MAX_PAGE_SIZE;

/** A repeated query key arrives as an array, a single one as a string: both become a list. */
function toList({ value }: { value: unknown }): unknown {
  if (typeof value === 'string') return [value];
  return value;
}

/** `PUT /reports/workload/:userId/capacity` (T-2070): a person's own capacity, or null for the agency's. */
export class SetJobCapacityDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    minimum: JOB_CAPACITY_MIN,
    maximum: JOB_CAPACITY_MAX,
    description:
      "Open jobs at once. Null puts the person back on the agency's capacity.",
  })
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: 'Enter the capacity as a whole number.' })
  @Min(JOB_CAPACITY_MIN, {
    message: `Enter a capacity from ${JOB_CAPACITY_MIN} to ${JOB_CAPACITY_MAX}.`,
  })
  @Max(JOB_CAPACITY_MAX, {
    message: `Enter a capacity from ${JOB_CAPACITY_MIN} to ${JOB_CAPACITY_MAX}.`,
  })
  capacity: number | null;
}

/** One person's capacity after a change. */
export class JobCapacityResponse {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  /** What applies now: their own capacity, else the agency's. */
  @ApiProperty()
  capacity: number;

  @ApiProperty({ type: Number, nullable: true })
  ownCapacity: number | null;
}

/** `GET /reports/workload/assignees`: the people the assign picker lists, to rank them by load. */
export class AssigneeLoadQuery {
  @ApiProperty({
    type: 'array',
    items: { type: 'string', format: 'uuid' },
    minItems: 1,
    maxItems: ASSIGNEE_LOAD_MAX,
    description: 'The people to look up. Repeat the key.',
  })
  @Transform(toList)
  @IsArray({ message: 'Choose the people to look up.' })
  @ArrayMinSize(1, { message: 'Choose the people to look up.' })
  @ArrayMaxSize(ASSIGNEE_LOAD_MAX, {
    message: `Look up at most ${ASSIGNEE_LOAD_MAX} people at once.`,
  })
  @ArrayUnique({ message: 'Name each person only once.' })
  @IsUUID('all', { each: true, message: 'Choose valid people.' })
  userIds: string[];
}

/** One assignable person's load: every open job they are on, against their capacity. */
export class AssigneeLoadRow {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty()
  openJobs: number;

  @ApiProperty()
  capacity: number;

  @ApiProperty({ enum: WORKLOAD_LEVELS })
  level: WorkloadLevel;
}

export class AssigneeLoadResponse {
  /** The asked-for people the caller may assign, in the order asked; anyone else is left out. */
  @ApiProperty({ type: [AssigneeLoadRow] })
  items: AssigneeLoadRow[];
}

/**
 * `GET /reports/workload/assignable-people` (T-2454, T-2444aa): one page of the active team leads and recruiters the caller
 * may put on a requirement, searched by name, email or designation.
 */
export class AssignablePeopleQuery extends PaginationQuery {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Leave out the people already on this requirement.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a requirement.' })
  excludeRequirementId?: string;
}

/** One assignable person with the load the picker shows next to the name. */
export class AssignablePersonResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ['TL', 'RECRUITER'] })
  role: 'TL' | 'RECRUITER';

  @ApiProperty({ type: String, nullable: true })
  designation: string | null;

  @ApiProperty()
  openJobs: number;

  @ApiProperty()
  capacity: number;

  @ApiProperty({ enum: WORKLOAD_LEVELS })
  level: WorkloadLevel;
}

export class AssignablePeoplePage implements Page<AssignablePersonResponse> {
  @ApiProperty({ type: [AssignablePersonResponse] })
  items: AssignablePersonResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
