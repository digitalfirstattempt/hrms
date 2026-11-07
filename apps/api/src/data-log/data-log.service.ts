import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { normalizePhone } from '../candidates/phone.js';
import { dataLogScope } from '../common/data-scope.js';
import { fromDbDate, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateDataLogEntryDto } from './dto/create-data-log-entry.dto.js';
import type {
  DataLogEntryPage,
  DataLogEntryResponse,
} from './dto/data-log-entry.response.js';
import type { ListDataLogQuery } from './dto/list-data-log.query.js';
import type { UpdateDataLogEntryDto } from './dto/update-data-log-entry.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOT_FOUND = 'This data log row was not found.';
export const DATA_LOG_PHONE_TAKEN =
  'Your data log already has this phone number.';

/** The fields of `DataLogEntryResponse`. Every role that may see a row sees all of them. */
const ENTRY_SELECT = {
  id: true,
  name: true,
  phone: true,
  source: true,
  status: true,
  nextFollowUpOn: true,
  remark: true,
  owner: { select: PERSON_SELECT },
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.DataLogEntrySelect;

type EntryRow = Prisma.DataLogEntryGetPayload<{ select: typeof ENTRY_SELECT }>;

function toResponse(row: EntryRow): DataLogEntryResponse {
  return {
    ...row,
    nextFollowUpOn: fromDbDate(row.nextFollowUpOn),
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * The `q` filter of the list: the name or remark contains the text (ignoring case); a number-like
 * `q` with 3 or more digits matches phones that contain those digits.
 */
export function dataLogSearch(q: string): Prisma.DataLogEntryWhereInput {
  const contains = { contains: q, mode: 'insensitive' } as const;
  const or: Prisma.DataLogEntryWhereInput[] = [
    { name: contains },
    { remark: contains },
  ];
  // A whole number typed as `+91 98765-43210` is looked up in its stored form.
  const digits = normalizePhone(q) ?? q.replace(/\D/g, '');
  if (digits.length >= 3 && /^[\d\s()+.-]+$/.test(q)) {
    or.push({ phone: { contains: digits } });
  }
  return { OR: or };
}

/**
 * The Team Lead data log (T-795, D-129, F-038): a Team Lead's own tracking sheet. Every read and
 * write is limited to `dataLogScope` (a TL's own rows; the Manager chain and the Owner read);
 * writes also to rows that are not archived. Anything else is 404. A phone is unique per owner,
 * archived rows included (409). Rows are archived, never deleted.
 */
@Injectable()
export class DataLogService {
  constructor(private readonly prisma: PrismaService) {}

  /** Rows in the caller's scope, newest first. Archived ones are left out. */
  async list(
    caller: Caller,
    query: ListDataLogQuery,
  ): Promise<DataLogEntryPage> {
    const filters: Prisma.DataLogEntryWhereInput[] = [
      dataLogScope(caller),
      { archivedAt: null },
    ];
    if (query.source) filters.push({ source: query.source });
    if (query.status) filters.push({ status: query.status });
    if (query.q) filters.push(dataLogSearch(query.q));
    const where: Prisma.DataLogEntryWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.dataLogEntry.findMany({
        where,
        select: ENTRY_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.dataLogEntry.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One row in the caller's scope, archived or not; 404 otherwise. */
  async findOne(caller: Caller, id: string): Promise<DataLogEntryResponse> {
    const row = await this.prisma.dataLogEntry.findFirst({
      where: { AND: [{ id }, dataLogScope(caller)] },
      select: ENTRY_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  /** Adds a row owned by the caller. A phone already in the caller's data log is 409. */
  async create(
    caller: Caller,
    dto: CreateDataLogEntryDto,
  ): Promise<DataLogEntryResponse> {
    await this.assertPhoneFree(caller.id, dto.phone);
    try {
      const row = await this.prisma.dataLogEntry.create({
        data: {
          ...dto,
          nextFollowUpOn: toDbDate(dto.nextFollowUpOn),
          ownerId: caller.id,
        },
        select: ENTRY_SELECT,
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(DATA_LOG_PHONE_TAKEN);
      }
      throw error;
    }
  }

  /** Edits a row that is not archived. A phone another of the caller's rows has is 409. */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateDataLogEntryDto,
  ): Promise<DataLogEntryResponse> {
    const entry = await this.findActive(caller, id);
    if (dto.phone !== undefined) {
      await this.assertPhoneFree(entry.ownerId, dto.phone, id);
    }
    try {
      // Only while still active, so an edit can't land after an archive that raced it.
      const { count } = await this.prisma.dataLogEntry.updateMany({
        where: { id, archivedAt: null },
        data: { ...dto, nextFollowUpOn: toDbDate(dto.nextFollowUpOn) },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(DATA_LOG_PHONE_TAKEN);
      }
      throw error;
    }
    return this.findOne(caller, id);
  }

  /**
   * Archives a row (never deletes). Archived in between (a second archive at once) is a 404, so
   * the first archive's time is never overwritten.
   */
  async archive(caller: Caller, id: string): Promise<DataLogEntryResponse> {
    await this.findActive(caller, id);
    const { count } = await this.prisma.dataLogEntry.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    return this.findOne(caller, id);
  }

  /** A row in scope that is not archived; 404 otherwise. */
  private async findActive(caller: Caller, id: string) {
    const row = await this.prisma.dataLogEntry.findFirst({
      where: { AND: [{ id }, dataLogScope(caller), { archivedAt: null }] },
      select: { id: true, ownerId: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  /** 409 when the owner already has a row with this phone (archived too), other than `exceptId`. */
  private async assertPhoneFree(
    ownerId: string,
    phone: string,
    exceptId?: string,
  ) {
    const taken = await this.prisma.dataLogEntry.findFirst({
      where: {
        ownerId,
        phone,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw new ConflictException(DATA_LOG_PHONE_TAKEN);
  }
}
