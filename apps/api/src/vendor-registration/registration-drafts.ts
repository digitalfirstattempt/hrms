import { VENDOR_DRAFT_LINK_DAYS } from '@fa/shared';
import {
  hashOnboardingToken,
  looksLikeToken,
} from '../client-onboarding/onboarding-token.js';
import type { Prisma } from '../generated/prisma/client.js';
import { DAY_MS, openWhere } from '../vendors/vendor-drafts.service.js';

/**
 * When a vendor's resume link stops (T-2150, D-2430): 7 days from the last save, never after the draft idles out or the
 * shared link it was saved on closes.
 */
export function resumeLinkExpiry(
  now: Date,
  draftExpiresAt: Date,
  registrationLinkExpiresAt: Date,
): Date {
  return new Date(
    Math.min(
      now.getTime() + VENDOR_DRAFT_LINK_DAYS * DAY_MS,
      draftExpiresAt.getTime(),
      registrationLinkExpiresAt.getTime(),
    ),
  );
}

/**
 * The one lookup of a vendor's open draft by its resume token: on this shared link, resume link not expired, draft open.
 * A malformed token is `null` (never reaches the database); an unknown, replaced, expired, ended or other link's token
 * matches nothing.
 */
export function openRegistrationDraftWhere(
  registrationLinkId: string,
  token: string,
  now: Date,
): Prisma.VendorOnboardingDraftWhereInput | null {
  if (!looksLikeToken(token)) return null;
  return {
    AND: [
      { registrationLinkId },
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
  registrationLinkId: string,
  token: string | undefined,
  vendorId: string,
  now: Date,
): Promise<void> {
  if (token === undefined) return;
  const where = openRegistrationDraftWhere(registrationLinkId, token, now);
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
