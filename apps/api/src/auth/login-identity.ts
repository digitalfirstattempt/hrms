import type { PrismaService } from '../prisma/prisma.service.js';

export const STAFF_EMAIL_IS_VENDOR_LOGIN =
  'This email is already a vendor portal login. Use a different email for the staff member.';
export const VENDOR_LOGIN_IS_STAFF_EMAIL =
  'This email belongs to a staff member. Use the agency’s own email for its portal login.';

/**
 * One login, one principal (T-706, D-080): an email is either a staff `users` row or a vendor
 * `vendor_users` login, never both. `email` is already through `normalizeEmail`, and both tables
 * store it lower-case (T-109), so a plain equality is case-insensitive. The unique indexes are per
 * table, so this check is the only thing joining them; both write paths call it before writing.
 */
export async function isStaffEmail(
  prisma: PrismaService,
  email: string,
): Promise<boolean> {
  const row = await prisma.user.findFirst({
    where: { email },
    select: { id: true },
  });
  return row !== null;
}

export async function isVendorLoginEmail(
  prisma: PrismaService,
  email: string,
): Promise<boolean> {
  const row = await prisma.vendorUser.findUnique({
    where: { email },
    select: { id: true },
  });
  return row !== null;
}
