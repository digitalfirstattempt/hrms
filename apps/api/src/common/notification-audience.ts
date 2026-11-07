import { Logger } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { type AgencyCaller, inAgency } from './agency.js';

/** The most people one broadcast notice (an announcement, a policy) is written for. */
export const NOTIFICATION_AUDIENCE_MAX = 5000;

const logger = new Logger('NotificationAudience');

/**
 * The ids a broadcast notice goes to (T-804): active people of the author's agency matching `audience` (T-822,
 * D-600: a notice never leaves its agency, whatever the audience filter says), never the author. Pass the
 * transaction client of the change that causes the notice, then the ids to `createNotifications`.
 */
export async function audienceIds(
  db: Pick<Prisma.TransactionClient, 'user'>,
  author: AgencyCaller & { id: string },
  audience: Prisma.UserWhereInput,
): Promise<string[]> {
  const people = await db.user.findMany({
    where: {
      AND: [
        audience,
        { ...inAgency(author), archivedAt: null, id: { not: author.id } },
      ],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
    take: NOTIFICATION_AUDIENCE_MAX + 1,
  });
  if (people.length > NOTIFICATION_AUDIENCE_MAX) {
    logger.warn(
      `Notice audience cut to ${NOTIFICATION_AUDIENCE_MAX} people (author ${author.id}).`,
    );
  }
  return people.slice(0, NOTIFICATION_AUDIENCE_MAX).map((p) => p.id);
}
