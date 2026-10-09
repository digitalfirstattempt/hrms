import { ROLES, type Role } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A staff member named on a record: a task's assignee, a meeting's organiser or attendee. */
export class PersonSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

/** The Prisma `select` that returns a `PersonSummary`. */
export const PERSON_SELECT = { id: true, name: true, role: true } as const;
