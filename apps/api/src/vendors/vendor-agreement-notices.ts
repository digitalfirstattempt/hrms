import type { Prisma } from '../generated/prisma/client.js';
import {
  copyMessage,
  createNotifications,
} from '../common/create-notifications.js';
import { createVendorNotifications } from '../common/create-vendor-notifications.js';

type Tx = Prisma.TransactionClient;

/** The kind of the notice a new agreement version raises (T-2201, D-22201). */
export const AGREEMENT_PUBLISHED_KIND = 'VENDOR_AGREEMENT_PUBLISHED' as const;

/** Vendors told at once, so no read of the vendors is unbounded. */
const BATCH = 500;

/** A vendor that can sign in to its portal: the vendors told of a new version. */
const ACTIVE_VENDOR = { archivedAt: null, status: 'ACTIVE' } as const;

/** One key per version: a vendor and a staff recipient are told of a version once, however often this runs. */
export function agreementPublishedKey(version: number): string {
  return `vendor-agreement:${version}`;
}

/** The vendor's sentence: what changed and what to do, never who published it. */
export function agreementPublishedMessage(version: number): string {
  return `Version ${version} of the vendor agreement is now in force. Read and accept it under Agreement before you put candidates forward.`;
}

/** Whom the staff copy says the notice was written to. */
const VENDORS_OF_AGENCY = "your agency's vendors";

/**
 * Tells every active vendor of every agency that a new agreement version is in force (T-2201, D-22201): one portal
 * notice each through `createVendorNotifications`, so the vendor's agency rule for the kind (D-2148) decides in-app
 * and the email to its main login. The people a rule names as recipients (roles and people, set by that agency's
 * Owner, D-1732) get one copy per agency through `createNotifications`, which also applies the rule's email and CC;
 * an agency with no rule or no recipients tells no staff, and an agency with no active vendor tells nobody. Written
 * in the publish transaction; `skipDuplicates` on the version's key makes a repeat a no-op. Returns vendor notices.
 */
export async function notifyAgreementPublished(
  tx: Tx,
  version: number,
): Promise<number> {
  const documentKey = agreementPublishedKey(version);
  const message = agreementPublishedMessage(version);
  const agencies = new Set<string>();
  let told = 0;
  let after: string | undefined;
  for (;;) {
    const vendors = await tx.vendor.findMany({
      where: {
        ...ACTIVE_VENDOR,
        ...(after === undefined ? {} : { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: { id: true, agencyId: true },
    });
    if (vendors.length === 0) break;
    for (const v of vendors) agencies.add(v.agencyId);
    told += await createVendorNotifications(
      tx,
      vendors.map((v) => ({
        vendorId: v.id,
        kind: AGREEMENT_PUBLISHED_KIND,
        documentKey,
        message,
      })),
    );
    if (vendors.length < BATCH) break;
    after = vendors[vendors.length - 1].id;
  }
  if (agencies.size === 0) return told;

  const rules = await tx.notificationEventSetting.findMany({
    where: {
      kind: AGREEMENT_PUBLISHED_KIND,
      agencyId: { in: [...agencies] },
      OR: [
        { recipientRoles: { isEmpty: false } },
        { recipientUserIds: { isEmpty: false } },
      ],
    },
    select: { agencyId: true, recipientRoles: true, recipientUserIds: true },
  });
  for (const rule of rules) {
    const people = await tx.user.findMany({
      where: {
        agencyId: rule.agencyId,
        archivedAt: null,
        OR: [
          { role: { in: rule.recipientRoles } },
          { id: { in: rule.recipientUserIds } },
        ],
      },
      select: { id: true },
    });
    await createNotifications(
      tx,
      people.map((p) => ({
        userId: p.id,
        kind: AGREEMENT_PUBLISHED_KIND,
        documentKey,
        message: copyMessage(VENDORS_OF_AGENCY, message),
      })),
      { skipDuplicates: true },
    );
  }
  return told;
}
