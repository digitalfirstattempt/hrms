import {
  AUDIT_AREA_LABEL,
  AUDIT_DEFAULT_DAYS,
  AUDIT_EXPORT_MAX_ROWS,
  AUDIT_MAX_DAYS,
  type AuditArea,
} from '@fa/shared';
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
import { csvField } from '../reports/report-csv.js';
import { AUDIT_UNION } from './audit.sources.js';
import type {
  AuditEventPage,
  AuditEventResponse,
} from './dto/audit-event.response.js';
import type { ExportAuditQuery } from './dto/export-audit.query.js';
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

type ExportRow = Row & { atIndia: string };

/** Rows one export query reads. */
const EXPORT_PAGE = 1000;

/** Lets Excel read UTF-8 names correctly. */
const BOM = '\uFEFF';

const EXPORT_COLUMNS = [
  'At (India time)',
  'Area',
  'Action',
  'Whose',
  'Detail',
  'By',
  'Event id',
];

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
    const { from, to, conditions } = this.filter(caller, query, now);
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
        const people = await actorsOf(db, caller, rows);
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

  /**
   * Every row the same filters list, newest first, as one CSV (T-2154, NEW-058, D-22154a). The window is the list's
   * (at most `AUDIT_MAX_DAYS`), over `AUDIT_EXPORT_MAX_ROWS` rows is a 400, never a cut-short file. The rows are read
   * `EXPORT_PAGE` at a time by keyset in one repeatable-read transaction, and the export writes its own `AUDIT_EXPORT`
   * read row in that transaction, so a file that is delivered is always recorded.
   */
  async export(
    caller: Pick<SessionUser, 'id' | 'agencyId'>,
    query: ExportAuditQuery,
    now = new Date(),
  ): Promise<{ fileName: string; csv: string }> {
    const { from, to, conditions } = this.filter(caller, query, now);
    const where = Prisma.join(conditions, ' AND ');
    const lines = await this.prisma.$transaction(
      async (db) => {
        const [{ total }] = await db.$queryRaw<{ total: number }[]>`
          SELECT COUNT(*)::int AS "total" FROM (${AUDIT_UNION}) AS "e" WHERE ${where}`;
        if (total > AUDIT_EXPORT_MAX_ROWS) {
          throw new BadRequestException(
            `This export has ${total} rows and a file holds at most ${AUDIT_EXPORT_MAX_ROWS}. Choose fewer days or a narrower search, then export again.`,
          );
        }
        const lines: string[] = [];
        let after: { at: Date; id: string } | null = null;
        for (;;) {
          const page: ExportRow[] = await db.$queryRaw<ExportRow[]>`
            SELECT "id", "at", "area", "action", "actorId", "subject", "detail",
              to_char(("at" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS "atIndia"
            FROM (${AUDIT_UNION}) AS "e"
            WHERE ${where}${after ? Prisma.sql` AND ("at", "id") < (${after.at}, ${after.id})` : Prisma.empty}
            ORDER BY "at" DESC, "id" DESC
            LIMIT ${EXPORT_PAGE}`;
          const names = new Map(
            (await actorsOf(db, caller, page)).map((p) => [p.id, p.name]),
          );
          for (const r of page) {
            lines.push(
              [
                r.atIndia,
                AUDIT_AREA_LABEL[r.area],
                r.action,
                r.subject,
                r.detail,
                (r.actorId && names.get(r.actorId)) || null,
                r.id,
              ]
                .map(csvField)
                .join(','),
            );
          }
          if (page.length < EXPORT_PAGE) break;
          const last = page[page.length - 1];
          after = { at: last.at, id: last.id };
        }
        await db.sensitiveRead.create({
          data: {
            kind: 'AUDIT_EXPORT',
            actorId: caller.id,
            rowCount: lines.length,
          },
        });
        return lines;
      },
      { ...READ_TRANSACTION, timeout: 300_000 },
    );
    const header = EXPORT_COLUMNS.map(csvField).join(',');
    return {
      fileName: `audit-log-${from}-to-${to}.csv`,
      csv: BOM + [header, ...lines].join('\r\n') + '\r\n',
    };
  }

  /** The tenant, window, area, actor and search terms the list and the export share. */
  private filter(
    caller: Pick<SessionUser, 'agencyId'>,
    query: ExportAuditQuery,
    now: Date,
  ): { from: string; to: string; conditions: Prisma.Sql[] } {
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
    return { from, to, conditions };
  }
}

/** The people of a page of rows who are in the caller's agency; anyone else stays unnamed. */
async function actorsOf(
  db: Prisma.TransactionClient,
  caller: Pick<SessionUser, 'agencyId'>,
  rows: Pick<Row, 'actorId'>[],
) {
  const actorIds = [
    ...new Set(rows.flatMap((r) => (r.actorId ? [r.actorId] : []))),
  ];
  return db.user.findMany({
    where: { id: { in: actorIds }, ...inAgency(caller) },
    select: PERSON_SELECT,
  });
}
