import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isOwner } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { attendanceScope } from '../common/data-scope.js';
import { createNotifications } from '../common/create-notifications.js';
import { fromDbDate, sentenceDay } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ListShortfallsQuery,
  ShortfallPage,
  ShortfallResponse,
} from './dto/shortfall.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Decider = Caller & Pick<SessionUser, 'name'>;

const NOT_FOUND = 'This shortfall was not found.';

export const SHORTFALL_SELECT = {
  id: true,
  shortMinutes: true,
  targetMinutes: true,
  status: true,
  decidedAt: true,
  note: true,
  decidedBy: { select: PERSON_SELECT },
  attendanceDay: {
    select: {
      day: true,
      user: { select: { ...PERSON_SELECT, reportsToId: true } },
    },
  },
} satisfies Prisma.AttendanceShortfallSelect;

type Row = Prisma.AttendanceShortfallGetPayload<{
  select: typeof SHORTFALL_SELECT;
}>;

/** The sentence for the person when their manager decides a shortfall (T-1690, D-1726). */
export function shortfallDecidedMessage(
  by: string,
  to: 'APPROVED' | 'REJECTED',
  day: string,
  note: string | null,
): string {
  const base =
    to === 'APPROVED'
      ? `${by} approved your hours shortfall of ${sentenceDay(day)}: it counts as a half day`
      : `${by} rejected your hours shortfall of ${sentenceDay(day)}: it stays a full day`;
  return note ? `${base}. ${note}` : base;
}

/**
 * Who may approve or reject a shortfall (T-1634): the person's own manager (one level up), or the
 * Owner for anyone. Nobody else decides their own, except the Owner who has no one above.
 */
export function canDecideShortfall(
  caller: Pick<Caller, 'id' | 'role'>,
  person: { id: string; reportsToId: string | null },
): boolean {
  if (isOwner(caller.role)) return true;
  return person.reportsToId === caller.id && person.id !== caller.id;
}

export function toShortfallResponse(
  caller: Caller,
  row: Row,
): ShortfallResponse {
  const { user } = row.attendanceDay;
  return {
    id: row.id,
    person: { id: user.id, name: user.name, role: user.role },
    day: fromDbDate(row.attendanceDay.day),
    targetMinutes: row.targetMinutes,
    shortMinutes: row.shortMinutes,
    status: row.status,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    note: row.note,
    countsAsHalfDay: row.status === 'APPROVED',
    canDecide: row.status === 'PENDING' && canDecideShortfall(caller, user),
  };
}

/** Active-hours shortfalls: raised at check-out by `AttendanceService`, decided here (T-1634). */
@Injectable()
export class ShortfallsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Shortfalls of the people in the caller's attendance scope, newest day first. */
  async list(
    caller: Caller,
    query: ListShortfallsQuery,
  ): Promise<ShortfallPage> {
    const where: Prisma.AttendanceShortfallWhereInput = {
      AND: [
        { attendanceDay: attendanceScope(caller) },
        query.status ? { status: query.status } : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.attendanceShortfall.findMany({
        where,
        select: SHORTFALL_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.attendanceShortfall.count({ where }),
    ]);
    return {
      items: rows.map((r) => toShortfallResponse(caller, r)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Approves (the day counts as a half day, D-1726) or rejects a pending shortfall. 404 outside the caller's scope, 403 when they
   * may see it but not decide it, 409 when it is no longer pending (also two deciders at once).
   */
  async decide(
    caller: Decider,
    id: string,
    to: 'APPROVED' | 'REJECTED',
    note: string | null,
    now = new Date(),
  ): Promise<ShortfallResponse> {
    const row = await this.prisma.attendanceShortfall.findFirst({
      where: { AND: [{ id }, { attendanceDay: attendanceScope(caller) }] },
      select: SHORTFALL_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    if (!canDecideShortfall(caller, row.attendanceDay.user)) {
      throw new ForbiddenException(
        'Only their manager or the Owner can approve or reject this shortfall.',
      );
    }
    const person = row.attendanceDay.user;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.attendanceShortfall.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: to, decidedById: caller.id, decidedAt: now, note },
      });
      if (count === 0) {
        throw new ConflictException('This shortfall has already been decided.');
      }
      // Tell the person (T-1690), unless the Owner decided their own day.
      if (person.id !== caller.id) {
        await createNotifications(tx, [
          {
            userId: person.id,
            kind: 'SHORTFALL_DECIDED',
            message: shortfallDecidedMessage(
              caller.name,
              to,
              fromDbDate(row.attendanceDay.day),
              note,
            ),
          },
        ]);
      }
    });
    const fresh = await this.prisma.attendanceShortfall.findFirstOrThrow({
      where: { id },
      select: SHORTFALL_SELECT,
    });
    return toShortfallResponse(caller, fresh);
  }
}
