import { ROLES, type RecordScope, type Role } from '@fa/shared';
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

  /**
   * Platform admin (T-1510, D-770): runs the product across agencies. Read from the database on every request, never
   * from the client or the token; only ever true for an Owner of the platform agency.
   */
  @ApiProperty()
  platformAdmin?: boolean;

  /**
   * The record access the Owner set (T-865, D-591); null or absent = the role's default. Loaded with the user on
   * every request so the data scope builders read it; never from the client. Not part of the API response:
   * `publicSessionUser` leaves it out, so there is no `@ApiProperty`.
   */
  recordScope?: RecordScope | null;

  /** The branch the Owner set (T-865). Null or absent = none. Not part of the API response either. */
  branch?: string | null;
}

/** The fields of `SessionUser` the API returns from login, MFA and `/auth/me` (not the data scope inputs). */
export function publicSessionUser(user: SessionUser): SessionUser {
  const { id, name, email, role, reportsToId, agencyId, platformAdmin } = user;
  return {
    id,
    name,
    email,
    role,
    reportsToId,
    agencyId,
    platformAdmin: platformAdmin === true,
  };
}
