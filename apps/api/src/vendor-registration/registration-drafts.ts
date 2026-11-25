import {
  VENDOR_DRAFT_LINK_DAYS,
  VENDOR_REGISTRATION_IDENTITY_KEYS,
} from '@fa/shared';
import {
  hashOnboardingToken,
  looksLikeToken,
} from '../client-onboarding/onboarding-token.js';
import type { Prisma } from '../generated/prisma/client.js';
import { DAY_MS, openWhere } from '../vendors/vendor-drafts.service.js';

/**
 * Where a vendor's saved registration lives: the shared link it was saved on (T-2150, D-2430) or the agency whose public
 * page it was saved on (T-2150a, D-22150a). A resume token opens a draft only in its own home.
 */
export type RegistrationDraftHome =
  { registrationLinkId: string } | { publicPageAgencyId: string };

/**
 * When a vendor's resume link stops (T-2150, D-2430): 7 days from the last save, never after the draft idles out or the
 * shared link it was saved on closes. The public page never expires, so a draft saved there passes `null`.
 */
export function resumeLinkExpiry(
  now: Date,
  draftExpiresAt: Date,
  registrationLinkExpiresAt: Date | null,
): Date {
  return new Date(
    Math.min(
      now.getTime() + VENDOR_DRAFT_LINK_DAYS * DAY_MS,
      draftExpiresAt.getTime(),
      registrationLinkExpiresAt?.getTime() ?? Number.POSITIVE_INFINITY,
    ),
  );
}

/**
 * The one lookup of a vendor's open draft by its resume token: in this home (shared link or agency page), resume link
 * not expired, draft open. A malformed token is `null` (never reaches the database); an unknown, replaced, expired,
 * ended or other home's token matches nothing.
 */
export function openRegistrationDraftWhere(
  home: RegistrationDraftHome,
  token: string,
  now: Date,
): Prisma.VendorOnboardingDraftWhereInput | null {
  if (!looksLikeToken(token)) return null;
  return {
    AND: [
      home,
      { linkTokenHash: hashOnboardingToken(token) },
      { linkExpiresAt: { gt: now } },
      openWhere(now),
    ],
  };
}

/**
 * Ends the vendor's draft inside the registration's transaction (T-2150): submitted, the vendor kept, the text and link
 * cleared. A draft that already ended or expired is left alone; the registration does not depend on it.
 */
export async function endRegistrationDraft(
  tx: Prisma.TransactionClient,
  home: RegistrationDraftHome,
  token: string | undefined,
  vendorId: string,
  now: Date,
): Promise<void> {
  if (token === undefined) return;
  const where = openRegistrationDraftWhere(home, token, now);
  if (!where) return;
  await tx.vendorOnboardingDraft.updateMany({
    where,
    data: {
      submittedAt: now,
      vendorId,
      data: {},
      linkTokenHash: null,
      linkExpiresAt: null,
    },
  });
}

/**
 * A draft's text without any identity, tax or bank number (T-2340, D-22340). The draft DTO has no such field and the
 * global pipe refuses unknown keys; this is the second line, so a clear number is never stored even if the DTO grows.
 */
export function withoutIdentityNumbers<T extends object>(data: T): T {
  const identityKeys = new Set<string>(VENDOR_REGISTRATION_IDENTITY_KEYS);
  return Object.fromEntries(
    Object.entries(data).filter(([key]) => !identityKeys.has(key)),
  ) as T;
}
