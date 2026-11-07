import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { SHIFT_TEMPLATES_MAX } from '@fa/shared';
import { formatShiftTime, parseShiftTime } from '../auth/shift.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AssignShiftDto } from './dto/assign-shift.dto.js';
import type { CreateShiftDto } from './dto/create-shift.dto.js';
import type { ShiftPage, ShiftResponse } from './dto/shift.response.js';
import type { UpdateShiftDto } from './dto/update-shift.dto.js';

const SELECT = {
  id: true,
  name: true,
  startMinute: true,
  endMinute: true,
} satisfies Prisma.ShiftSelect;

type Row = Prisma.ShiftGetPayload<{ select: typeof SELECT }>;

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** What an audit row keeps of a template. */
function fieldsOf(row: Row) {
  return {
    name: row.name,
    startMinute: row.startMinute,
    endMinute: row.endMinute,
  };
}

const NOT_FOUND = 'This shift was not found.';
const DUPLICATE = 'A shift with this name already exists.';

function toResponse(row: Row): ShiftResponse {
  return {
    id: row.id,
    name: row.name,
    shiftStart: formatShiftTime(row.startMinute),
    shiftEnd: formatShiftTime(row.endMinute),
  };
}

function assertDistinct(start: number, end: number): void {
  if (start === end) {
    throw new BadRequestException(
      "A shift can't start and end at the same time.",
    );
  }
}

/**
 * Named shifts (T-422, D-082). A shift is a template: assigning it copies its times onto
 * `users.shiftStartMinute` / `shiftEndMinute`, which stay the one source the login window (D-028)
 * and attendance (D-033) read. So editing or archiving a template never changes anyone's shift.
 * Owner only (the controller's roles). Every create, change, archive and assignment writes
 * `shift_changes` rows in the same transaction (who, when, from, to), under one advisory lock so
 * the count limit and the from/to chain hold.
 */
@Injectable()
export class ShiftsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, query: PaginationQuery): Promise<ShiftPage> {
    const where = { ...inAgency(caller), archivedAt: null };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.shift.findMany({
        where,
        select: SELECT,
        orderBy: [{ startMinute: 'asc' }, { name: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.shift.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(caller: Caller, dto: CreateShiftDto): Promise<ShiftResponse> {
    const startMinute = parseShiftTime(dto.shiftStart);
    const endMinute = parseShiftTime(dto.shiftEnd);
    assertDistinct(startMinute, endMinute);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx);
        const count = await tx.shift.count({
          where: { ...inAgency(caller), archivedAt: null },
        });
        if (count >= SHIFT_TEMPLATES_MAX) {
          throw new UnprocessableEntityException(
            `You can have at most ${SHIFT_TEMPLATES_MAX} shifts. Archive one you no longer use first.`,
          );
        }
        const created = await tx.shift.create({
          data: {
            name: dto.name,
            startMinute,
            endMinute,
            agencyId: caller.agencyId,
          },
          select: SELECT,
        });
        await tx.shiftChange.create({
          data: {
            shiftId: created.id,
            action: 'CREATED',
            toValue: fieldsOf(created),
            changedById: caller.id,
          },
        });
        return created;
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /** Changes the fields given. An edit that changes nothing writes nothing. */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateShiftDto,
  ): Promise<ShiftResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx);
        const current = await tx.shift.findFirst({
          where: { id, ...inAgency(caller), archivedAt: null },
          select: SELECT,
        });
        if (!current) throw new NotFoundException(NOT_FOUND);
        const next = {
          name: dto.name ?? current.name,
          startMinute:
            dto.shiftStart === undefined
              ? current.startMinute
              : parseShiftTime(dto.shiftStart),
          endMinute:
            dto.shiftEnd === undefined
              ? current.endMinute
              : parseShiftTime(dto.shiftEnd),
        };
        assertDistinct(next.startMinute, next.endMinute);
        const from = fieldsOf(current);
        if (JSON.stringify(next) === JSON.stringify(from)) return current;
        const saved = await tx.shift.update({
          where: { id },
          data: next,
          select: SELECT,
        });
        await tx.shiftChange.create({
          data: {
            shiftId: id,
            action: 'UPDATED',
            fromValue: from,
            toValue: next,
            changedById: caller.id,
          },
        });
        return saved;
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /** Archives a shift. People who were given its times keep them. 404 when it is gone or already archived. */
  async archive(caller: Caller, id: string): Promise<ShiftResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx);
      const current = await tx.shift.findFirst({
        where: { id, ...inAgency(caller), archivedAt: null },
        select: SELECT,
      });
      if (!current) throw new NotFoundException(NOT_FOUND);
      await tx.shift.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
      await tx.shiftChange.create({
        data: {
          shiftId: id,
          action: 'ARCHIVED',
          fromValue: fieldsOf(current),
          toValue: fieldsOf(current),
          changedById: caller.id,
        },
      });
      return current;
    });
    return toResponse(row);
  }

  /**
   * Copies the shift's times onto every named person, all or none, and writes one ASSIGNED row per
   * person whose shift really changes (their shift before and after). Only active people count; one
   * who is missing or archived fails the whole request (404) so the Owner sees the list was stale.
   * The people's rows are locked first, so a shift edit through `PATCH /employees` can't slip in
   * between the read of the old times and the write. The Owner may assign themselves: the shift is
   * stored but never enforced on them (D-028).
   */
  async assign(
    caller: Caller,
    id: string,
    dto: AssignShiftDto,
  ): Promise<{ assigned: number }> {
    return this.prisma.$transaction(async (tx) => {
      const shift = await tx.shift.findFirst({
        where: { id, ...inAgency(caller), archivedAt: null },
        select: SELECT,
      });
      if (!shift) throw new NotFoundException(NOT_FOUND);
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" IN (${Prisma.join(dto.userIds)}) AND "archivedAt" IS NULL ORDER BY "id" FOR UPDATE`;
      const people = await tx.user.findMany({
        where: {
          id: { in: dto.userIds },
          ...inAgency(caller),
          archivedAt: null,
        },
        select: { id: true, shiftStartMinute: true, shiftEndMinute: true },
      });
      if (people.length !== dto.userIds.length) {
        throw new NotFoundException(
          'Some of these people were not found. Reload the list and try again.',
        );
      }
      const toValue = {
        startMinute: shift.startMinute,
        endMinute: shift.endMinute,
      };
      const changed = people.filter(
        (p) =>
          p.shiftStartMinute !== shift.startMinute ||
          p.shiftEndMinute !== shift.endMinute,
      );
      await tx.user.updateMany({
        where: { id: { in: changed.map((p) => p.id) } },
        data: {
          shiftStartMinute: shift.startMinute,
          shiftEndMinute: shift.endMinute,
        },
      });
      await tx.shiftChange.createMany({
        data: changed.map((p) => ({
          shiftId: id,
          action: 'ASSIGNED' as const,
          userId: p.id,
          fromValue:
            p.shiftStartMinute === null || p.shiftEndMinute === null
              ? undefined
              : {
                  startMinute: p.shiftStartMinute,
                  endMinute: p.shiftEndMinute,
                },
          toValue,
          changedById: caller.id,
        })),
      });
      return { assigned: people.length };
    });
  }

  private lock(tx: Prisma.TransactionClient) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('shifts'))`;
  }
}
