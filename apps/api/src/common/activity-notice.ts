import type { NotificationKind } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import {
  createNotifications,
  type NotificationDb,
} from './create-notifications.js';
import { audienceIds } from './notification-audience.js';

/** The person whose action it is: their name opens the sentence, and they are never told. */
export type ActivityActor = { id: string; agencyId: string };

/**
 * The one writer of a "something happened" notice (T-2452, CH-13, D-22452): a record was added, a stage moved, an
 * interview was set or decided (a job closed by hand is already told: a Manager needs the Owner's approval, D-1734). It tells the people named (the record's own line: the owner, the Manager) and every
 * active Owner of the actor's agency, never the actor, never an archived person or another agency (`audienceIds`, one
 * read). Call it in the transaction of the change, after the write, so the notice and the event stay one unit.
 * Returns how many bell rows were written.
 */
export async function notifyActivity(
  tx: Pick<Prisma.TransactionClient, 'user'> & NotificationDb,
  actor: ActivityActor,
  notice: {
    kind: NotificationKind;
    /** The sentence, from the actor's name (read here, so a caller needs no `name`). */
    message: (actorName: string) => string;
    /** The people of the record's own line; null and undefined entries are skipped. */
    userIds: readonly (string | null | undefined)[];
    clientId?: string | null;
  },
): Promise<number> {
  const named = [...new Set(notice.userIds)].filter(
    (id): id is string => typeof id === 'string',
  );
  const ids = await audienceIds(tx, actor, {
    OR: [{ id: { in: named } }, { role: 'BOSS' }],
  });
  if (ids.length === 0) return 0;
  const { name } = await tx.user.findUniqueOrThrow({
    where: { id: actor.id },
    select: { name: true },
  });
  const message = notice.message(name);
  return createNotifications(
    tx,
    ids.map((userId) => ({
      userId,
      kind: notice.kind,
      message,
      ...(notice.clientId ? { clientId: notice.clientId } : {}),
    })),
  );
}
