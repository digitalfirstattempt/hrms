import type { Prisma } from '../generated/prisma/client.js';
import { inAgency } from '../common/agency.js';
import { createNotifications } from '../common/create-notifications.js';
import { createVendorNotifications } from '../common/create-vendor-notifications.js';

type Tx = Prisma.TransactionClient;

/** Which step of a vendor's own onboarding staff are told of (T-2089, D-2291). */
export type VendorOnboardingNotice = 'REGISTERED' | 'SUBMITTED';

const KIND = {
  REGISTERED: 'VENDOR_REGISTERED',
  SUBMITTED: 'VENDOR_APPROVAL_ASKED',
} as const;

/** The staff told of a vendor's onboarding: its active manager, else the agency's active Owners; and its name for them. */
async function staffOf(
  tx: Tx,
  vendorId: string,
): Promise<{ people: { id: string }[]; who: string }> {
  const vendor = await tx.vendor.findUniqueOrThrow({
    where: { id: vendorId },
    select: { name: true, code: true, ownerId: true, agencyId: true },
  });
  const manager = await tx.user.findFirst({
    where: { ...inAgency(vendor), id: vendor.ownerId, archivedAt: null },
    select: { id: true },
  });
  const people = manager
    ? [manager]
    : await tx.user.findMany({
        where: { ...inAgency(vendor), role: 'BOSS', archivedAt: null },
        select: { id: true },
      });
  return {
    people,
    who: `${vendor.name} (VEN-${String(vendor.code).padStart(4, '0')})`,
  };
}

/**
 * Tells staff that a vendor registered itself with its KYC files, or pressed Submit for approval (T-2089, D-2291): the
 * staff member who manages the vendor while active, else every active Owner of the vendor's agency. Written in the
 * caller's transaction, so the notice stands or falls with the step. `documentKey` `vendor-<step>:<vendor id>` with
 * `skipDuplicates` makes it once per person, vendor and step however often it runs.
 */
export async function notifyVendorOnboarding(
  tx: Tx,
  vendorId: string,
  step: VendorOnboardingNotice,
): Promise<void> {
  const { people, who } = await staffOf(tx, vendorId);
  await createNotifications(
    tx,
    people.map((p) => ({
      userId: p.id,
      kind: KIND[step],
      documentKey: `vendor-${step.toLowerCase()}:${vendorId}`,
      message:
        step === 'REGISTERED'
          ? `${who} registered with its KYC documents. Give it a portal login so it can submit for approval.`
          : `${who} submitted for approval. Its review can start.`,
    })),
    { skipDuplicates: true },
  );
}

/** A staff decision on a vendor's registration that the vendor and its staff are told of (T-2153, D-22153). */
export type VendorReviewNotice =
  | { step: 'CORRECTION'; key: string; label: string; comment: string }
  | { step: 'APPROVED'; key: string }
  | { step: 'REJECTED'; key: string; reason: string };

const REVIEW_KIND = {
  CORRECTION: 'VENDOR_CORRECTION_ASKED',
  APPROVED: 'VENDOR_APPROVED',
  REJECTED: 'VENDOR_REJECTED',
} as const;

/** Staff text as the end of a sentence: trimmed, with a full stop when it has none. */
function closed(text: string): string {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/** The vendor's sentence: what happened and what to do, never a staff name or internal note. */
export function vendorReviewMessage(notice: VendorReviewNotice): string {
  switch (notice.step) {
    case 'CORRECTION':
      return `A correction was asked on ${notice.label}: ${closed(notice.comment)} Upload a corrected file under Document requests.`;
    case 'APPROVED':
      return 'Your registration was approved. You can now see the jobs shared with you and put candidates forward.';
    case 'REJECTED':
      return `Your registration was rejected: ${closed(notice.reason)}`;
  }
}

/** The staff sentence about the same step. */
export function staffReviewMessage(
  who: string,
  notice: VendorReviewNotice,
): string {
  switch (notice.step) {
    case 'CORRECTION':
      return `A correction was asked of ${who} on ${notice.label}.`;
    case 'APPROVED':
      return `${who} was approved.`;
    case 'REJECTED':
      return `${who} was rejected: ${closed(notice.reason)}`;
  }
}

/**
 * Tells the vendor (portal notice, and its email when the agency's rule switches email on, D-2148) and its staff (the
 * same people as `notifyVendorOnboarding`; bell, and email by the same rule) that a correction was asked of it, or that
 * its registration was approved or rejected (T-2153, D-22153). Written in the caller's transaction; the emails are only
 * queued and `NotificationEmailRunner` sends them after commit. `key` names the one step (the review event, or the
 * request and its file version), so a vendor reopened and decided again is told again and a repeat is told once.
 */
export async function notifyVendorReview(
  tx: Tx,
  vendorId: string,
  notice: VendorReviewNotice,
): Promise<void> {
  const kind = REVIEW_KIND[notice.step];
  const documentKey = `vendor-${notice.step.toLowerCase()}:${notice.key}`;
  const { people, who } = await staffOf(tx, vendorId);
  const message = staffReviewMessage(who, notice);
  await createNotifications(
    tx,
    people.map((p) => ({ userId: p.id, kind, documentKey, message })),
    { skipDuplicates: true },
  );
  await createVendorNotifications(tx, [
    { vendorId, kind, documentKey, message: vendorReviewMessage(notice) },
  ]);
}
