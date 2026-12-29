import { canSeeVendorSeats, type Role } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { CandidateVendorSeat } from './dto/candidate.response.js';

/**
 * The select of the vendor login that added a candidate (`submittedByVendorUser`), only for `canSeeVendorSeats` roles
 * (Owner and Manager, T-1140, D-432): a seat's name is the vendor's staff, so nobody else reads it. False without a role.
 */
export function vendorSeatSelect(role?: Role) {
  return role && canSeeVendorSeats(role)
    ? ({
        select: { id: true, name: true, isMain: true },
      } satisfies Prisma.VendorUserDefaultArgs)
    : false;
}

/** The seat to name: only a recruiter seat with a name; the vendor's main login is the agency itself (T-1140, D-432). */
export function vendorSeatOf(
  login:
    { id: string; name: string | null; isMain: boolean } | null | undefined,
): CandidateVendorSeat | null {
  return login && !login.isMain && login.name
    ? { id: login.id, name: login.name }
    : null;
}
