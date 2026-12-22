import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isOwner, isRecruiter } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  candidateScope,
  candidateWriteScope,
  peopleScope,
  taskScope,
} from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs, PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateTaskDto } from './dto/create-task.dto.js';
import type { ListTasksQuery, TaskDueWindow } from './dto/list-tasks.query.js';
import type {
  AssigneePage,
  TaskCandidate,
  TaskPage,
  TaskResponse,
} from './dto/task.response.js';
import type { UpdateTaskDto } from './dto/update-task.dto.js';
import { createNotifications } from '../common/create-notifications.js';

type Caller = Pick<SessionUser, 'id' | 'name' | 'role' | 'agencyId'>;

const TASK_SELECT = {
  id: true,
  kind: true,
  title: true,
  notes: true,
  dueDate: true,
  status: true,
  completedAt: true,
  assignee: { select: PERSON_SELECT },
  createdBy: { select: PERSON_SELECT },
  candidateId: true,
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.TaskSelect;

const CANDIDATE_REF_SELECT = {
  id: true,
  code: true,
  name: true,
} satisfies Prisma.CandidateSelect;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The `where` for a due window, relative to `today` (the India business day as a `@db.Date` value). */
export function dueWindowWhere(
  due: TaskDueWindow,
  today: Date,
): Prisma.TaskWhereInput {
  const tomorrow = new Date(today.getTime() + DAY_MS);
  switch (due) {
    case 'OVERDUE':
      return { dueDate: { lt: today }, status: { not: 'DONE' } };
    case 'TODAY':
      return { dueDate: today };
    case 'TOMORROW':
      return { dueDate: tomorrow };
    case 'LATER':
      return { dueDate: { gt: tomorrow } };
    case 'DUE':
      return { dueDate: { lte: today }, status: { not: 'DONE' } };
  }
}

/**
 * Why the caller may not make this change, or `null` when they may. The creator and the Owner may
 * change anything; the assignee only the status; anyone else who can see the task, nothing.
 */
export function taskEditError(
  caller: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
  task: { assigneeId: string; createdById: string },
  dto: UpdateTaskDto,
): string | null {
  if (isOwner(caller.role) || task.createdById === caller.id) return null;
  const statusOnly = Object.entries(dto).every(
    ([key, value]) => key === 'status' || value === undefined,
  );
  if (task.assigneeId === caller.id) {
    return statusOnly
      ? null
      : 'You can only change the status of a task given to you.';
  }
  return 'Only the person who created this task can change it.';
}

/** The notification sentence for a new assignee. */
export function assignedMessage(
  by: string,
  kind: 'TASK' | 'FOLLOW_UP',
  title: string,
): string {
  return `${by} gave you a ${kind === 'TASK' ? 'task' : 'follow-up'}: ${title}`;
}

/** The candidate each row points at, among those the caller may see (`candidateScope`, not archived). */
type VisibleCandidates = ReadonlyMap<string, TaskCandidate>;

function toResponse(
  { candidateId, ...row }: TaskRow,
  candidates: VisibleCandidates,
): TaskResponse {
  return {
    ...row,
    candidate: (candidateId && candidates.get(candidateId)) || null,
    dueDate: fromDbDate(row.dueDate),
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

const FOLLOW_UP_NEEDS_DATE = 'Choose when to follow up.';
const ONLY_FOLLOW_UPS_LINK = 'Only a follow-up can be linked to a candidate.';
const CANDIDATE_NOT_VISIBLE = 'Choose a candidate you can see.';

/**
 * Tasks, personal to-dos and follow-ups (T-403, D-019). Visibility is `taskScope`; assignees must
 * be in `peopleScope`. Giving a task to someone else writes their in-app notification in the same
 * transaction. A follow-up may name the candidate it is about (T-410): the caller must see that
 * candidate (`candidateScope`) to link it, and every reader gets the candidate only when they can
 * see it themselves.
 */
@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, query: ListTasksQuery): Promise<TaskPage> {
    const filters: Prisma.TaskWhereInput[] = [
      taskScope(caller),
      { archivedAt: null },
    ];
    if (query.kind) filters.push({ kind: query.kind });
    if (query.status) filters.push({ status: query.status });
    if (query.view === 'MINE') filters.push({ assigneeId: caller.id });
    if (query.view === 'CREATED') {
      filters.push({ createdById: caller.id, assigneeId: { not: caller.id } });
    }
    if (query.due)
      filters.push(dueWindowWhere(query.due, toDbDate(indiaDay(new Date()))));
    if (query.q) {
      filters.push({ title: { contains: query.q, mode: 'insensitive' } });
    }
    const where: Prisma.TaskWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.task.findMany({
        where,
        select: TASK_SELECT,
        orderBy: [
          { dueDate: { sort: 'asc', nulls: 'last' } },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        ...pageArgs(query),
      }),
      this.prisma.task.count({ where }),
    ]);
    const candidates = await this.visibleCandidates(this.prisma, caller, rows);
    return {
      items: rows.map((row) => toResponse(row, candidates)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Active people the caller may give tasks to or invite (`peopleScope`), by name. */
  async assignees(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<AssigneePage> {
    const filters: Prisma.UserWhereInput[] = [
      peopleScope(caller),
      { archivedAt: null },
    ];
    if (query.q) {
      filters.push({ name: { contains: query.q, mode: 'insensitive' } });
    }
    const where: Prisma.UserWhereInput = { AND: filters };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: { ...PERSON_SELECT, designation: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async create(caller: Caller, dto: CreateTaskDto): Promise<TaskResponse> {
    const kind = dto.kind ?? 'TASK';
    if (kind === 'FOLLOW_UP' && !dto.dueDate) {
      throw new BadRequestException(FOLLOW_UP_NEEDS_DATE);
    }
    const assigneeId = dto.assigneeId ?? caller.id;
    await this.assertAssignable(caller, assigneeId, kind);
    if (dto.candidateId) {
      await this.assertLinkable(caller, kind, dto.candidateId);
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.task.create({
        data: {
          kind,
          title: dto.title,
          notes: dto.notes ?? null,
          dueDate: toDbDate(dto.dueDate) ?? null,
          assigneeId,
          createdById: caller.id,
          candidateId: dto.candidateId ?? null,
        },
        select: TASK_SELECT,
      });
      if (assigneeId !== caller.id) {
        await createNotifications(tx, [
          {
            userId: assigneeId,
            kind: kind === 'TASK' ? 'TASK_ASSIGNED' : 'FOLLOW_UP_ASSIGNED',
            message: assignedMessage(caller.name, kind, row.title),
            taskId: row.id,
          },
        ]);
      }
      return toResponse(row, await this.visibleCandidates(tx, caller, [row]));
    });
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateTaskDto,
  ): Promise<TaskResponse> {
    const task = await this.visible(caller, id);
    const error = taskEditError(caller, task, dto);
    if (error) throw new ForbiddenException(error);
    if (task.kind === 'FOLLOW_UP' && dto.dueDate === null) {
      throw new BadRequestException(FOLLOW_UP_NEEDS_DATE);
    }
    const newAssigneeId =
      dto.assigneeId !== undefined && dto.assigneeId !== task.assigneeId
        ? dto.assigneeId
        : null;
    if (newAssigneeId) {
      await this.assertAssignable(caller, newAssigneeId, task.kind);
    }
    if (dto.candidateId) {
      await this.assertLinkable(caller, task.kind, dto.candidateId);
    }

    return this.prisma.$transaction(async (tx) => {
      // Re-read inside the transaction: the task may have been archived or changed since `visible`.
      const current = await tx.task.findFirst({
        where: { id, archivedAt: null },
        select: { status: true },
      });
      if (!current) throw new NotFoundException('This task was not found.');
      let completedAt: Date | null | undefined;
      if (dto.status !== undefined && dto.status !== current.status) {
        completedAt = dto.status === 'DONE' ? new Date() : null;
      }
      const { count } = await tx.task.updateMany({
        where: { id, archivedAt: null, status: current.status },
        data: {
          title: dto.title,
          notes: dto.notes,
          dueDate: toDbDate(dto.dueDate),
          assigneeId: dto.assigneeId,
          candidateId: dto.candidateId,
          status: dto.status,
          completedAt,
        },
      });
      if (count === 0) {
        throw new ConflictException(
          'This task was just changed. Reload and try again.',
        );
      }
      const row = await tx.task.findUniqueOrThrow({
        where: { id },
        select: TASK_SELECT,
      });
      if (newAssigneeId && newAssigneeId !== caller.id) {
        await createNotifications(tx, [
          {
            userId: newAssigneeId,
            kind: row.kind === 'TASK' ? 'TASK_ASSIGNED' : 'FOLLOW_UP_ASSIGNED',
            message: assignedMessage(caller.name, row.kind, row.title),
            taskId: row.id,
          },
        ]);
      }
      return toResponse(row, await this.visibleCandidates(tx, caller, [row]));
    });
  }

  /**
   * Archives a task (never deletes). Only its creator or the Owner. Archived in between (a second
   * archive at once) is a 404, so the first archive's time is never overwritten.
   */
  async archive(caller: Caller, id: string): Promise<TaskResponse> {
    const task = await this.visible(caller, id);
    if (!isOwner(caller.role) && task.createdById !== caller.id) {
      throw new ForbiddenException(
        'Only the person who created this task can remove it.',
      );
    }
    const { count } = await this.prisma.task.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException('This task was not found.');
    const row = await this.prisma.task.findUniqueOrThrow({
      where: { id },
      select: TASK_SELECT,
    });
    return toResponse(
      row,
      await this.visibleCandidates(this.prisma, caller, [row]),
    );
  }

  /** The candidates these rows point at that the caller may see: one query for the whole page. */
  private async visibleCandidates(
    db: Pick<Prisma.TransactionClient, 'candidate'>,
    caller: Caller,
    rows: readonly Pick<TaskRow, 'candidateId'>[],
  ): Promise<VisibleCandidates> {
    const ids = [
      ...new Set(rows.flatMap((r) => (r.candidateId ? [r.candidateId] : []))),
    ];
    if (ids.length === 0) return new Map();
    const found = await db.candidate.findMany({
      where: {
        AND: [
          { id: { in: ids } },
          { archivedAt: null },
          candidateScope(caller),
        ],
      },
      select: CANDIDATE_REF_SELECT,
    });
    return new Map(found.map((c) => [c.id, c]));
  }

  /** 400 unless this is a follow-up and the caller may see the candidate (`candidateScope`). */
  private async assertLinkable(
    caller: Caller,
    kind: 'TASK' | 'FOLLOW_UP',
    candidateId: string,
  ) {
    if (kind !== 'FOLLOW_UP') {
      throw new BadRequestException(ONLY_FOLLOW_UPS_LINK);
    }
    const found = await this.prisma.candidate.count({
      where: {
        AND: [
          { id: candidateId },
          { archivedAt: null },
          candidateWriteScope(caller),
        ],
      },
    });
    if (found === 0) throw new BadRequestException(CANDIDATE_NOT_VISIBLE);
  }

  /** An active task the caller can see, or 404. */
  private async visible(caller: Caller, id: string) {
    const task = await this.prisma.task.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, taskScope(caller)] },
      select: {
        id: true,
        kind: true,
        status: true,
        assigneeId: true,
        createdById: true,
      },
    });
    if (!task) throw new NotFoundException('This task was not found.');
    return task;
  }

  /**
   * 400 unless the person is active and in the caller's `peopleScope`. Follow-ups go to recruiters
   * only: the Follow-ups page is a Recruiter page (`NAV`), so anyone else could never see one.
   */
  private async assertAssignable(
    caller: Caller,
    userId: string,
    kind: 'TASK' | 'FOLLOW_UP',
  ) {
    const person = await this.prisma.user.findFirst({
      where: {
        AND: [{ id: userId }, { archivedAt: null }, peopleScope(caller)],
      },
      select: { id: true, role: true },
    });
    if (!person) {
      throw new BadRequestException(
        'You can give tasks only to yourself or someone in your team.',
      );
    }
    if (kind === 'FOLLOW_UP' && !isRecruiter(person.role)) {
      throw new BadRequestException('Follow-ups can only go to a recruiter.');
    }
  }
}
