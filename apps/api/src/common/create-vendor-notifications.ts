import { isPopupNotificationKind, type NotificationKind } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { notificationEmailSubject } from './create-notifications.js';

/** The delegates `createVendorNotifications` needs; pass the caller's transaction client. */
export type VendorNotificationDb = Pick<
  Prisma.TransactionClient,
  | 'vendor'
  | 'vendorNotification'
  | 'platformNotificationEvent'
  | 'notificationEventSetting'
  | 'notificationEmail'
>;

/** One portal notice for one vendor. `message` speaks to the vendor: never a staff name, client, fee or internal note. */
export type VendorNotice = {
  vendorId: string;
  kind: NotificationKind;
  documentKey: string;
  message: string;
};

/**
 * The one way to write vendor portal notices (T-2153, D-22153), the vendor-side twin of `createNotifications`. A kind
 * the platform switched off writes nothing. The vendor's agency rule for the kind (D-2148) decides delivery: no rule =
 * in-app only; in-app off writes a hidden row only when email is on; email on queues one `notification_emails` row to
 * the vendor's main login, which `NotificationEmailRunner` sends after commit. It never carries the rule's CC: those are
 * internal addresses the vendor must not see (D-041), and they get the staff email of the same event. Recipient roles
 * and people of the rule are staff and come from the staff notice of the same event. A vendor cannot mute a kind. The key
 * `(vendorId, kind, documentKey)` with `skipDuplicates` tells each vendor once per event. Returns notices written.
 */
export async function createVendorNotifications(
  db: VendorNotificationDb,
  notices: readonly VendorNotice[],
): Promise<number> {
  if (notices.length === 0) return 0;
  const off = new Set(
    (
      await db.platformNotificationEvent.findMany({
        where: { enabled: false },
        select: { kind: true },
      })
    ).map((e) => e.kind),
  );
  const open = notices.filter((n) => !off.has(n.kind));
  if (open.length === 0) return 0;
  const vendors = await db.vendor.findMany({
    where: { id: { in: [...new Set(open.map((n) => n.vendorId))] } },
    select: {
      id: true,
      agencyId: true,
      archivedAt: true,
      logins: {
        where: { isMain: true, disabledAt: null },
        select: { id: true },
      },
    },
  });
  const vendorOf = new Map(vendors.map((v) => [v.id, v]));
  const rules = await db.notificationEventSetting.findMany({
    where: {
      kind: { in: [...new Set(open.map((n) => n.kind))] },
      agencyId: { in: [...new Set(vendors.map((v) => v.agencyId))] },
    },
    select: {
      agencyId: true,
      kind: true,
      inApp: true,
      email: true,
    },
  });
  const ruleOf = new Map(rules.map((r) => [`${r.agencyId}:${r.kind}`, r]));
  const ruleFor = (n: Pick<VendorNotice, 'vendorId' | 'kind'>) => {
    const vendor = vendorOf.get(n.vendorId);
    if (!vendor) return undefined;
    // A vendor popup kind with no rule is emailed to the main login (T-2343, D-22343); a stored rule wins.
    return (
      ruleOf.get(`${vendor.agencyId}:${n.kind}`) ??
      (isPopupNotificationKind(n.kind)
        ? { agencyId: vendor.agencyId, kind: n.kind, inApp: true, email: true }
        : undefined)
    );
  };

  const data = open.flatMap((n) => {
    const vendor = vendorOf.get(n.vendorId);
    if (!vendor || vendor.archivedAt) return [];
    const rule = ruleFor(n);
    if (!rule || rule.inApp) return [{ ...n, hidden: false }];
    return rule.email ? [{ ...n, hidden: true }] : [];
  });
  if (data.length === 0) return 0;
  const written = await db.vendorNotification.createManyAndReturn({
    data,
    select: { vendorId: true, kind: true, message: true },
    skipDuplicates: true,
  });

  const emails: Prisma.NotificationEmailCreateManyInput[] = [];
  for (const n of written) {
    const rule = ruleFor(n);
    const login = vendorOf.get(n.vendorId)?.logins[0];
    if (!rule?.email || !login) continue;
    emails.push({
      agencyId: rule.agencyId,
      vendorUserId: login.id,
      kind: n.kind,
      subject: notificationEmailSubject(n.kind, false),
      text: n.message,
      cc: [],
    });
  }
  if (emails.length > 0)
    await db.notificationEmail.createMany({ data: emails });
  return written.length;
}
