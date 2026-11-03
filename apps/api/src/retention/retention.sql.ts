import type { RetentionClass } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';

/**
 * The rows of each class that are past `days`, as one `WHERE` the count and the delete share, so the number the Owner
 * sees is the number deleted. Age is measured by the database's `now()`, never this process's clock, so a skewed or faked
 * clock can never delete a live row (D-175). A session's age runs from when it ended, a notification's from when it was
 * read; unread notices and live sessions have no age and are never matched.
 */
export function expiredWhere(
  dataClass: RetentionClass,
  days: number,
): { table: Prisma.Sql; where: Prisma.Sql } {
  const cutoff = Prisma.sql`now() - make_interval(days => ${days})`;
  switch (dataClass) {
    case 'LOGIN_RECORDS':
      return {
        table: Prisma.raw('"login_records"'),
        where: Prisma.sql`"createdAt" < ${cutoff}`,
      };
    case 'ENDED_SESSIONS':
      return {
        table: Prisma.raw('"user_sessions"'),
        where: Prisma.sql`("revokedAt" < ${cutoff} OR "expiresAt" < ${cutoff})`,
      };
    case 'READ_NOTIFICATIONS':
      return {
        table: Prisma.raw('"notifications"'),
        where: Prisma.sql`"readAt" IS NOT NULL AND "readAt" < ${cutoff}`,
      };
  }
}
