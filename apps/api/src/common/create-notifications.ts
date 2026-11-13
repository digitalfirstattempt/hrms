import { isRequiredNotificationKind } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The one way to write bell notifications (T-788, D-124). A person's muted kinds (`users.mutedNotificationKinds`)
 * are applied here: a muted kind writes no row for that person. A required kind is never dropped, even if a mute
 * is stored for it. Pass the transaction client from the caller's own `$transaction`, so the notice and the event
 * stay one unit. Returns how many rows were written.
 */
export async function createNotifications(
  db: Pick<
    Prisma.TransactionClient,
    'user' | 'notification' | 'platformNotificationEvent'
  >,
  rows: readonly Prisma.NotificationCreateManyInput[],
  options: { skipDuplicates?: boolean } = {},
): Promise<number> {
  if (rows.length === 0) return 0;
  // A kind the platform switched off (T-1633, D-1180) is dropped for everyone; required kinds can never be off.
  const off = new Set(
    (
      await db.platformNotificationEvent.findMany({
        where: { enabled: false },
        select: { kind: true },
      })
    ).map((e) => e.kind),
  );
  const open = rows.filter((row) => !off.has(row.kind));
  if (open.length === 0) return 0;
  const people = await db.user.findMany({
    where: { id: { in: [...new Set(open.map((row) => row.userId))] } },
    select: { id: true, mutedNotificationKinds: true },
  });
  const muted = new Map(people.map((p) => [p.id, p.mutedNotificationKinds]));
  const wanted = open.filter(
    (row) =>
      isRequiredNotificationKind(row.kind) ||
      !muted.get(row.userId)?.includes(row.kind),
  );
  if (wanted.length === 0) return 0;
  const { count } = await db.notification.createMany({
    data: wanted,
    skipDuplicates: options.skipDuplicates,
  });
  return count;
}
