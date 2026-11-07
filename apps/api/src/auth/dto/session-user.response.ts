import { ROLES, type Role } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The signed-in user. Returned by login and `/auth/me`, and attached to each request. */
export class SessionUser {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  reportsToId: string | null;

  /** The agency (tenant) the user belongs to (T-822, D-600). Read from the database on every request. */
  @ApiProperty({ format: 'uuid' })
  agencyId: string;
}
