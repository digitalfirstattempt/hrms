import { AUDIT_DEFAULT_DAYS, AUDIT_MAX_DAYS, type AuditArea } from '@fa/shared';
import { BadRequestException, Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import {
  addDays,
  daysBetween,
  indiaDay,
  indiaDayStart,
  isRealDay,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_UNION } from './audit.sources.js';
import type {
  AuditEventPage,
  AuditEventResponse,
} from './dto/audit-event.response.js';
import type { ListAuditQuery } from './dto/list-audit.query.js';

type Row = {
  id: string;
  at: Date;
  area: AuditArea;
  action: string;
  actorId: string | null;
  subject: string | null;
  detail: string | null;
};

/**
 * The days a request reads: both given, or one given with the default span, or the last
 * `AUDIT_DEFAULT_DAYS` ending today. Both ends inclusive, at most `AUDIT_MAX_DAYS` apart (D-190).
 */
export function auditWindow(
  query: Pick<ListAuditQuery, 'from' | 'to'>,
  now: Date,
): { from: string; to: string } {
  for (const [label, day] of [
    ['from', query.from],
    ['to', query.to],
  ] as const) {
    if (day !== undefined && !isRealDay(day)) {
      throw new BadRequestException(`Enter a real ${label} date.`);
    }
  }
  const span = AUDIT_DEFAULT_DAYS - 1;
  const to =
    query.to ?? (query.from ? addDays(query.from, span) : indiaDay(now));
  const from = query.from ?? addDays(to, -span);
  if (to < from) {
    throw new BadRequestException('The to date is before the from date.');
  }
  if (daysBetween(from, to) + 1 > AUDIT_MAX_DAYS) {
    throw new BadRequestException(
      `Pick at most ${AUDIT_MAX_DAYS} days at a time.`,
    );
  }
  return { from, to };
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Pick<SessionUser, 'agencyId'>,
    query: ListAuditQuery,
    now = new Date(),
  ): Promise<AuditEventPage> {
    const { from, to } = auditWindow(query, now);
    // Tenant (T-822, D-600): the sources have no common root, so a row belongs to the agency of the person who did it. A row
    // with no known actor is not listed, except a sign-in attempt for an unknown email (`ACCESS`): it belongs to no agency, shows
    // the address it came from and never the email typed, and the Owner reads it to spot guessing. A step of the system itself (a renewal, a trial ending, T-1521, D-890) has no actor and names its agency in `agencyId`.
    const conditions = [
      Prisma.sql`("actorId" IN (SELECT "id" FROM "users" WHERE "agencyId" = ${caller.agencyId}) OR "agencyId" = ${caller.agencyId} OR ("actorId" IS NULL AND "area" = 'ACCESS'))`,
      Prisma.sql`"at" >= ${indiaDayStart(from)}`,
      Prisma.sql`"at" < ${indiaDayStart(addDays(to, 1))}`,
    ];
    // Sign-ins are most of the rows, so the default view leaves them out; `area=ACCESS` shows them. Sign-in window
    // approvals, revokes and uses are approvals, so the default view keeps them (T-2092, D-2272). `approval` is a
    // constant per branch of the union, like the area, so Postgres still skips the sign-in tables.
    conditions.push(
      query.area
        ? Prisma.sql`"area" = ${query.area}`
        : Prisma.sql`("area" <> 'ACCESS' OR "approval")`,
    );
    if (query.actorId) {
      conditions.push(Prisma.sql`"actorId" = ${query.actorId}`);
    }
    if (query.q) {
      // position() reads the text literally, so `%` and `_` in the search need no escaping.
      conditions.push(
        Prisma.sql`position(lower(${query.q}) in lower(concat_ws(' ', "action", "subject", "detail"))) > 0`,
      );
    }
    const base = Prisma.sql`FROM (${AUDIT_UNION}) AS "e" WHERE ${Prisma.join(conditions, ' AND ')}`;
    const { skip, take } = pageArgs(query);

    const { rows, total, people } = await this.prisma.$transaction(
      async (db) => {
        const rows = await db.$queryRaw<Row[]>`
          SELECT "id", "at", "area", "action", "actorId", "subject", "detail" ${base}
          ORDER BY "at" DESC, "id" DESC
          LIMIT ${take} OFFSET ${skip}`;
        // A short page after the first one already tells the total; only a full or empty page counts.
        const total =
          rows.length > 0 && rows.length < take
            ? skip + rows.length
            : rows.length === 0 && skip === 0
              ? 0
              : (
                  await db.$queryRaw<{ total: number }[]>`
                    SELECT COUNT(*)::int AS "total" ${base}`
                )[0].total;
        const actorIds = [
          ...new Set(rows.flatMap((r) => (r.actorId ? [r.actorId] : []))),
        ];
        const people = await db.user.findMany({
          where: { id: { in: actorIds }, ...inAgency(caller) },
          select: PERSON_SELECT,
        });
        return { rows, total, people };
      },
      READ_TRANSACTION,
    );

    const byId = new Map(people.map((p) => [p.id, p]));
    const items: AuditEventResponse[] = rows.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      area: r.area,
      action: r.action,
      subject: r.subject,
      detail: r.detail,
      actor: (r.actorId && byId.get(r.actorId)) || null,
    }));
    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      from,
      to,
    };
  }
}
