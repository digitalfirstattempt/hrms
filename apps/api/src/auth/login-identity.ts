import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * Most people, across agencies, who may hold one email (T-1502, D-800). Sign-in checks the password
 * against this many hashes every time so its duration does not tell how many agencies hold the
 * email; creating a holder past it is refused.
 */
export const MAX_SAME_EMAIL_HOLDERS = 5;
export const EMAIL_HELD_TOO_WIDELY =
  'This email is already used in too many agencies. Use a different email.';

/** True when `email` already has the most holders sign-in can tell apart. */
export async function emailHoldersFull(
  prisma: Pick<Prisma.TransactionClient, 'user'>,
  email: string,
  exceptId?: string,
): Promise<boolean> {
  const held = await prisma.user.count({
    where: { email, ...(exceptId ? { id: { not: exceptId } } : {}) },
  });
  return held >= MAX_SAME_EMAIL_HOLDERS;
}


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
