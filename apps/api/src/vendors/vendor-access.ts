import { NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export const VENDOR_NOT_FOUND = 'This vendor was not found.';

/**
 * The vendor `id` when it is in the caller's `vendorScope` (404 otherwise, so its existence does not leak).
 * `live` leaves archived vendors out: writes use it, reads do not.
 */
export async function findVendorInScope<S extends Prisma.VendorSelect>(
  prisma: Pick<PrismaService, 'vendor'>,
  caller: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
  id: string,
  select: S,
  live: boolean,
): Promise<Prisma.VendorGetPayload<{ select: S }>> {
  const vendor = await prisma.vendor.findFirst({
    where: {
      AND: [{ id }, vendorScope(caller), live ? { archivedAt: null } : {}],
    },
    select,
  });
  if (!vendor) throw new NotFoundException(VENDOR_NOT_FOUND);
  return vendor as Prisma.VendorGetPayload<{ select: S }>;
}
