import type { Prisma } from '../generated/prisma/client.js';
import { inAgency } from '../common/agency.js';
import { createNotifications } from '../common/create-notifications.js';

type Tx = Prisma.TransactionClient;

/** Which step of a vendor's own onboarding staff are told of (T-2089, D-2291). */
export type VendorOnboardingNotice = 'REGISTERED' | 'SUBMITTED';

const KIND = {
  REGISTERED: 'VENDOR_REGISTERED',
  SUBMITTED: 'VENDOR_APPROVAL_ASKED',
} as const;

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
  const who = `${vendor.name} (VEN-${String(vendor.code).padStart(4, '0')})`;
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
