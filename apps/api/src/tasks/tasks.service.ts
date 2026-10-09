import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { peopleScope, taskScope } from '../common/data-scope.js';
import { pageArgs, PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateTaskDto } from './dto/create-task.dto.js';
import type { ListTasksQuery, TaskDueWindow } from './dto/list-tasks.query.js';
import type {
  AssigneePage,
  TaskPage,
  TaskResponse,
} from './dto/task.response.js';
import type { UpdateTaskDto } from './dto/update-task.dto.js';

type Caller = Pick<SessionUser, 'id' | 'name' | 'role'>;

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
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.TaskSelect;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>;

const DAY_MS = 24 * 60 * 60 * 1000;

const KOLKATA_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's business date in Asia/Kolkata, as the `@db.Date` value Prisma uses (UTC midnight). */
export function kolkataToday(now: Date = new Date()): Date {
  return new Date(`${KOLKATA_DATE.format(now)}T00:00:00.000Z`);
}

/** The `where` for a due window, relative to `today` (a `kolkataToday` value). */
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
  }
}

/**
 * Why the caller may not make this change, or `null` when they may. The creator and the Owner may
 * change anything; the assignee only the status; anyone else who can see the task, nothing.
 */
export function taskEditError(
  caller: Pick<SessionUser, 'id' | 'role'>,
  task: { assigneeId: string; createdById: string },
  dto: UpdateTaskDto,
): string | null {
  if (caller.role === 'BOSS' || task.createdById === caller.id) return null;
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

function toResponse(row: TaskRow): TaskResponse {
  return {
    ...row,
    dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/** `YYYY-MM-DD` as the `@db.Date` value Prisma expects; `null`/`undefined` pass through. */
function toDbDate(value: string | null | undefined): Date | null | undefined {
  if (value === null || value === undefined) return value;
  return new Date(`${value}T00:00:00.000Z`);
}

const FOLLOW_UP_NEEDS_DATE = 'Choose when to follow up.';

/**
 * Tasks, personal to-dos and follow-ups (T-403, D-019). Visibility is `taskScope`; assignees must
 * be in `peopleScope`. Giving a task to someone else writes their in-app notification in the same
 * transaction.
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
    if (query.due) filters.push(dueWindowWhere(query.due, kolkataToday()));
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
    return {
      items: rows.map(toResponse),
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
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.task.create({
        data: {
          kind,
          title: dto.title,
          notes: dto.notes ?? null,
          dueDate: toDbDate(dto.dueDate) ?? null,
          assigneeId,
          createdById: caller.id,
        },
        select: TASK_SELECT,
      });
      if (assigneeId !== caller.id) {
        await tx.notification.create({
          data: {
            userId: assigneeId,
            kind: kind === 'TASK' ? 'TASK_ASSIGNED' : 'FOLLOW_UP_ASSIGNED',
            message: assignedMessage(caller.name, kind, row.title),
            taskId: row.id,
          },
        });
      }
      return toResponse(row);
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

    let completedAt: Date | null | undefined;
    if (dto.status !== undefined && dto.status !== task.status) {
      completedAt = dto.status === 'DONE' ? new Date() : null;
    }

    return this.prisma.$transaction(async (tx) => {
      const row = await tx.task.update({
        where: { id },
        data: {
          title: dto.title,
          notes: dto.notes,
          dueDate: toDbDate(dto.dueDate),
          assigneeId: dto.assigneeId,
          status: dto.status,
          completedAt,
        },
        select: TASK_SELECT,
      });
      if (newAssigneeId && newAssigneeId !== caller.id) {
        await tx.notification.create({
          data: {
            userId: newAssigneeId,
            kind: row.kind === 'TASK' ? 'TASK_ASSIGNED' : 'FOLLOW_UP_ASSIGNED',
            message: assignedMessage(caller.name, row.kind, row.title),
            taskId: row.id,
          },
        });
      }
      return toResponse(row);
    });
  }

  /** Archives a task (never deletes). Only its creator or the Owner. */
  async archive(caller: Caller, id: string): Promise<TaskResponse> {
    const task = await this.visible(caller, id);
    if (caller.role !== 'BOSS' && task.createdById !== caller.id) {
      throw new ForbiddenException(
        'Only the person who created this task can remove it.',
      );
    }
    const row = await this.prisma.task.update({
      where: { id },
      data: { archivedAt: new Date() },
      select: TASK_SELECT,
    });
    return toResponse(row);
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
    if (kind === 'FOLLOW_UP' && person.role !== 'RECRUITER') {
      throw new BadRequestException('Follow-ups can only go to a recruiter.');
    }
  }
}
