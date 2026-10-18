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
import type { Prisma } from '../generated/prisma/client.js';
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
 * Owner only (the controller's roles).
 */
@Injectable()
export class ShiftsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: PaginationQuery): Promise<ShiftPage> {
    const where = { archivedAt: null };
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

  async create(dto: CreateShiftDto): Promise<ShiftResponse> {
    const startMinute = parseShiftTime(dto.shiftStart);
    const endMinute = parseShiftTime(dto.shiftEnd);
    assertDistinct(startMinute, endMinute);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // One lock so two adds at once can't pass the count limit together.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('shifts'))`;
        const count = await tx.shift.count({ where: { archivedAt: null } });
        if (count >= SHIFT_TEMPLATES_MAX) {
          throw new UnprocessableEntityException(
            `You can have at most ${SHIFT_TEMPLATES_MAX} shifts. Archive one you no longer use first.`,
          );
        }
        return tx.shift.create({
          data: { name: dto.name, startMinute, endMinute },
          select: SELECT,
        });
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  async update(id: string, dto: UpdateShiftDto): Promise<ShiftResponse> {
    const current = await this.prisma.shift.findFirst({
      where: { id, archivedAt: null },
      select: SELECT,
    });
    if (!current) throw new NotFoundException(NOT_FOUND);
    const startMinute =
      dto.shiftStart === undefined
        ? current.startMinute
        : parseShiftTime(dto.shiftStart);
    const endMinute =
      dto.shiftEnd === undefined
        ? current.endMinute
        : parseShiftTime(dto.shiftEnd);
    assertDistinct(startMinute, endMinute);
    try {
      const row = await this.prisma.shift.update({
        where: { id },
        data: { name: dto.name ?? current.name, startMinute, endMinute },
        select: SELECT,
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /** Archives a shift. People who were given its times keep them. 404 when it is gone or already archived. */
  async archive(id: string): Promise<ShiftResponse> {
    const current = await this.prisma.shift.findFirst({
      where: { id, archivedAt: null },
      select: SELECT,
    });
    if (!current) throw new NotFoundException(NOT_FOUND);
    await this.prisma.shift.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
    return toResponse(current);
  }

  /**
   * Copies the shift's times onto every named person, all or none. Only active people count; one
   * who is missing or archived fails the whole request (404) so the Owner sees the list was stale.
   * The Owner may assign themselves: the shift is stored but never enforced on them (D-028).
   */
  async assign(id: string, dto: AssignShiftDto): Promise<{ assigned: number }> {
    return this.prisma.$transaction(async (tx) => {
      const shift = await tx.shift.findFirst({
        where: { id, archivedAt: null },
        select: SELECT,
      });
      if (!shift) throw new NotFoundException(NOT_FOUND);
      const { count } = await tx.user.updateMany({
        where: { id: { in: dto.userIds }, archivedAt: null },
        data: {
          shiftStartMinute: shift.startMinute,
          shiftEndMinute: shift.endMinute,
        },
      });
      if (count !== dto.userIds.length) {
        throw new NotFoundException(
          'Some of these people were not found. Reload the list and try again.',
        );
      }
      return { assigned: count };
    });
  }
}
