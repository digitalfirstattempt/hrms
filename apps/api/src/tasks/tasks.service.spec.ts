import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { candidateScope, candidateWriteScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  assignedMessage,
  dueWindowWhere,
  taskEditError,
  TasksService,
} from './tasks.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e5f1a-3c4d-4e6f-8a9b-1c2d3e4f5a6b';
const CAND = '4f6c9d5e-7081-4ca3-8def-5a6b7c8d9e0f';

describe('dueWindowWhere', () => {
  const today = new Date('2026-10-09T00:00:00.000Z');
  const tomorrow = new Date('2026-10-10T00:00:00.000Z');

  it('overdue is before today and not done', () => {
    expect(dueWindowWhere('OVERDUE', today)).toEqual({
      dueDate: { lt: today },
      status: { not: 'DONE' },
    });
  });

  it('due is today or earlier and not done (T-2507)', () => {
    expect(dueWindowWhere('DUE', today)).toEqual({
      dueDate: { lte: today },
      status: { not: 'DONE' },
    });
  });

  it('today, tomorrow and later match the business date', () => {
    expect(dueWindowWhere('TODAY', today)).toEqual({ dueDate: today });
    expect(dueWindowWhere('TOMORROW', today)).toEqual({ dueDate: tomorrow });
    expect(dueWindowWhere('LATER', today)).toEqual({
      dueDate: { gt: tomorrow },
    });
  });
});

describe('taskEditError', () => {
  const givenToMe = { assigneeId: ME, createdById: OTHER };
  const mine = { assigneeId: OTHER, createdById: ME };

  it('the creator may change anything', () => {
    expect(
      taskEditError(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'TL',
        },
        mine,
        {
          title: 'Call Deepa',
          assigneeId: ME,
        },
      ),
    ).toBeNull();
  });

  it('the Owner may change anything', () => {
    expect(
      taskEditError(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'BOSS',
        },
        { ...mine, createdById: OTHER },
        {
          title: 'Call Deepa',
        },
      ),
    ).toBeNull();
  });

  it('the assignee may change only the status', () => {
    const me = {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: ME,
      role: 'RECRUITER',
    } as const;
    expect(taskEditError(me, givenToMe, { status: 'DONE' })).toBeNull();
    expect(
      taskEditError(me, givenToMe, { status: 'DONE', title: undefined }),
    ).toBeNull();
    expect(taskEditError(me, givenToMe, { title: 'Something else' })).toBe(
      'You can only change the status of a task given to you.',
    );
  });

  it('someone who only sees the task may not change it', () => {
    expect(
      taskEditError(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'MANAGER',
        },
        { assigneeId: OTHER, createdById: OTHER },
        { status: 'DONE' },
      ),
    ).toBe('Only the person who created this task can change it.');
  });
});

describe('assignedMessage', () => {
  it('names who gave it and what it is', () => {
    expect(assignedMessage('Deepa', 'TASK', 'Send the CVs')).toBe(
      'Deepa gave you a task: Send the CVs',
    );
    expect(assignedMessage('Deepa', 'FOLLOW_UP', 'Call back')).toBe(
      'Deepa gave you a follow-up: Call back',
    );
  });
});

describe('TasksService', () => {
  // 20:00 UTC on 9 Oct is 10 Oct in India.
  const NOW = new Date('2026-10-09T20:00:00Z');
  const TODAY = new Date('2026-10-10T00:00:00.000Z');
  const TASK = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
  const NEW = '2d4a7b3c-5e6f-4a81-8bcd-3e4f5a6b7c8d';
  const as = (role: Role) => ({
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    name: 'Deepa',
    role,
  });
  const person = (id: string) => ({ id, name: 'Deepa', role: 'RECRUITER' });
  const candidate = { id: CAND, code: 7, name: 'Deepa' };
  const row = (
    over: { kind?: string; assigneeId?: string; candidateId?: string } = {},
  ) => ({
    id: TASK,
    kind: over.kind ?? 'TASK',
    title: 'Send the CVs',
    notes: null,
    dueDate: new Date('2026-10-12T00:00:00.000Z'),
    status: 'TODO',
    completedAt: null,
    assignee: person(over.assigneeId ?? OTHER),
    createdBy: person(ME),
    candidateId: over.candidateId ?? null,
    createdAt: new Date('2026-10-09T10:00:00Z'),
    archivedAt: null,
  });
  /** `taskScope` for a Recruiter: tasks they created or that are assigned to them. */
  const recruiterScope = {
    OR: [{ createdById: ME }, { assignee: { id: ME } }],
  };
  /** `peopleScope` for a TL: themselves and their direct reports. */
  const tlPeople = { OR: [{ id: ME }, { reportsToId: ME }] };

  let prisma: {
    task: Record<
      | 'findMany'
      | 'count'
      | 'findFirst'
      | 'update'
      | 'updateMany'
      | 'findUniqueOrThrow',
      ReturnType<typeof vi.fn>
    >;
    user: Record<'findMany' | 'count' | 'findFirst', ReturnType<typeof vi.fn>>;
    candidate: Record<'findMany' | 'count', ReturnType<typeof vi.fn>>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let tx: {
    task: Record<
      'create' | 'findFirst' | 'updateMany' | 'findUniqueOrThrow',
      ReturnType<typeof vi.fn>
    >;
    notification: { createMany: ReturnType<typeof vi.fn> };
    platformNotificationEvent: { findMany: ReturnType<typeof vi.fn> };
    notificationEventSetting: { findMany: ReturnType<typeof vi.fn> };
    user: { findMany: ReturnType<typeof vi.fn> };
    candidate: { findMany: ReturnType<typeof vi.fn> };
  };
  let service: TasksService;

  /** `visible` finds this task. */
  const existing = (
    over: Partial<{
      kind: 'TASK' | 'FOLLOW_UP';
      status: 'TODO' | 'IN_PROGRESS' | 'DONE';
      assigneeId: string;
      createdById: string;
    }> = {},
  ) => {
    prisma.task.findFirst.mockResolvedValueOnce({
      id: TASK,
      kind: 'TASK',
      status: 'TODO',
      assigneeId: OTHER,
      createdById: ME,
      ...over,
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    tx = {
      task: {
        create: vi.fn().mockResolvedValue(row()),
        findFirst: vi.fn().mockResolvedValue({ status: 'TODO' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
      },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      candidate: { findMany: vi.fn().mockResolvedValue([]) },
    };
    prisma = {
      task: {
        findMany: vi.fn().mockResolvedValue([row()]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn(),
        update: vi.fn().mockResolvedValue(row()),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn(),
      },
      candidate: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(1),
      },
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (client: typeof tx) => Promise<unknown>)(tx),
      ),
    };
    service = new TasksService(prisma as unknown as PrismaService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('list', () => {
    it('pages tasks in scope, by due date with undated last', async () => {
      const page = await service.list(as('RECRUITER'), {
        view: 'ALL',
        page: 2,
        pageSize: 25,
      });
      const where = { AND: [recruiterScope, { archivedAt: null }] };
      expect(prisma.task.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [
            { dueDate: { sort: 'asc', nulls: 'last' } },
            { createdAt: 'desc' },
            { id: 'asc' },
          ],
          skip: 25,
          take: 25,
        }),
      );
      expect(prisma.task.count).toHaveBeenCalledWith({ where });
      const shown = Object.fromEntries(
        Object.entries(row()).filter(([key]) => key !== 'candidateId'),
      );
      expect(page).toEqual({
        items: [
          {
            ...shown,
            candidate: null,
            dueDate: '2026-10-12',
            completedAt: null,
            createdAt: '2026-10-09T10:00:00.000Z',
            archivedAt: null,
          },
        ],
        total: 1,
        page: 2,
        pageSize: 25,
      });
    });

    it('shows the linked candidate only when the caller can see them (T-410)', async () => {
      prisma.task.findMany.mockResolvedValue([
        row({ kind: 'FOLLOW_UP', candidateId: CAND }),
      ]);
      prisma.candidate.findMany.mockResolvedValueOnce([candidate]);
      const seen = await service.list(as('RECRUITER'), {
        view: 'ALL',
        page: 1,
        pageSize: 20,
      });
      expect(prisma.candidate.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [CAND] } },
            { archivedAt: null },
            candidateScope(as('RECRUITER')),
          ],
        },
        select: { id: true, code: true, name: true },
      });
      expect(seen.items[0].candidate).toEqual(candidate);
      expect(seen.items[0]).not.toHaveProperty('candidateId');

      const hidden = await service.list(as('RECRUITER'), {
        view: 'ALL',
        page: 1,
        pageSize: 20,
      });
      expect(hidden.items[0].candidate).toBeNull();
    });

    it('does not look candidates up when no row has one', async () => {
      await service.list(as('TL'), { view: 'ALL', page: 1, pageSize: 20 });
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
    });

    it('applies every filter, with the due window from the Kolkata date', async () => {
      await service.list(as('BOSS'), {
        view: 'MINE',
        kind: 'FOLLOW_UP',
        status: 'TODO',
        due: 'TODAY',
        q: 'cv',
        page: 1,
        pageSize: 20,
      });
      expect(prisma.task.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { assignee: { agencyId: '00000000-0000-4000-8000-000000000001' } },
            { archivedAt: null },
            { kind: 'FOLLOW_UP' },
            { status: 'TODO' },
            { assigneeId: ME },
            { dueDate: TODAY },
            { title: { contains: 'cv', mode: 'insensitive' } },
          ],
        },
      });
    });

    it('"created" means given to someone else', async () => {
      await service.list(as('TL'), { view: 'CREATED', page: 1, pageSize: 20 });
      expect(prisma.task.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { OR: [{ createdById: ME }, { assignee: tlPeople }] },
            { archivedAt: null },
            { createdById: ME, assigneeId: { not: ME } },
          ],
        },
      });
    });

    it('Accounts sees no tasks', async () => {
      await service.list(as('ACCOUNTS'), {
        view: 'ALL',
        page: 1,
        pageSize: 20,
      });
      expect(prisma.task.count).toHaveBeenCalledWith({
        where: { AND: [{ id: { in: [] } }, { archivedAt: null }] },
      });
    });
  });

  it('pages active people the caller may assign, by name', async () => {
    const people = [{ ...person(OTHER), designation: null }];
    prisma.user.findMany.mockResolvedValueOnce(people);
    prisma.user.count.mockResolvedValueOnce(1);
    const page = await service.assignees(as('TL'), {
      q: 'dee',
      page: 1,
      pageSize: 10,
    });
    const where = {
      AND: [
        tlPeople,
        { archivedAt: null },
        { name: { contains: 'dee', mode: 'insensitive' } },
      ],
    };
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where,
      select: {
        id: true,
        name: true,
        role: true,
        designation: true,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: 0,
      take: 10,
    });
    expect(prisma.user.count).toHaveBeenCalledWith({ where });
    expect(page).toEqual({ items: people, total: 1, page: 1, pageSize: 10 });
  });

  describe('create', () => {
    it('a follow-up needs a date', async () => {
      await expect(
        service.create(as('TL'), { kind: 'FOLLOW_UP', title: 'Call back' }),
      ).rejects.toThrow(new BadRequestException('Choose when to follow up.'));
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('a personal to-do goes to the caller and notifies nobody', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'TL',
      });
      tx.task.create.mockResolvedValueOnce(row({ assigneeId: ME }));
      await service.create(as('TL'), { title: 'Send the CVs' });
      expect(prisma.user.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ id: ME }, { archivedAt: null }, tlPeople] },
        }),
      );
      expect(tx.task.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            kind: 'TASK',
            title: 'Send the CVs',
            notes: null,
            dueDate: null,
            assigneeId: ME,
            createdById: ME,
            candidateId: null,
          },
        }),
      );
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('a task for someone else notifies them in the same transaction', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: OTHER,
        role: 'RECRUITER',
      });
      const res = await service.create(as('TL'), {
        title: 'Send the CVs',
        dueDate: '2026-10-12',
        assigneeId: OTHER,
      });
      expect(tx.task.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            dueDate: new Date('2026-10-12T00:00:00.000Z'),
            assigneeId: OTHER,
            createdById: ME,
          }) as unknown,
        }),
      );
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: OTHER,
            kind: 'TASK_ASSIGNED',
            message: 'Deepa gave you a task: Send the CVs',
            taskId: TASK,
          },
        ],
      });
      expect(res.dueDate).toBe('2026-10-12');
    });

    it('a follow-up notifies as a follow-up', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: OTHER,
        role: 'RECRUITER',
      });
      tx.task.create.mockResolvedValueOnce(row({ kind: 'FOLLOW_UP' }));
      await service.create(as('TL'), {
        kind: 'FOLLOW_UP',
        title: 'Send the CVs',
        dueDate: '2026-10-12',
        assigneeId: OTHER,
      });
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            kind: 'FOLLOW_UP_ASSIGNED',
            message: 'Deepa gave you a follow-up: Send the CVs',
          }) as unknown,
        ],
      });
    });

    it('a follow-up may be linked to a candidate the caller can see (T-410)', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'RECRUITER',
      });
      tx.task.create.mockResolvedValueOnce(
        row({ kind: 'FOLLOW_UP', assigneeId: ME, candidateId: CAND }),
      );
      tx.candidate.findMany.mockResolvedValueOnce([candidate]);
      const res = await service.create(as('RECRUITER'), {
        kind: 'FOLLOW_UP',
        title: 'Call back',
        dueDate: '2026-10-12',
        candidateId: CAND,
      });
      expect(prisma.candidate.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: CAND },
            { archivedAt: null },
            candidateWriteScope(as('RECRUITER')),
          ],
        },
      });
      expect(tx.task.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ candidateId: CAND }) as unknown,
        }),
      );
      expect(res.candidate).toEqual(candidate);
    });

    it('a candidate outside the caller scope is a 400 and nothing is written (T-410)', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'RECRUITER',
      });
      prisma.candidate.count.mockResolvedValueOnce(0);
      await expect(
        service.create(as('RECRUITER'), {
          kind: 'FOLLOW_UP',
          title: 'Call back',
          dueDate: '2026-10-12',
          candidateId: CAND,
        }),
      ).rejects.toThrow(
        new BadRequestException('Choose a candidate you can see.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a plain task cannot be linked to a candidate (T-410)', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'TL',
      });
      await expect(
        service.create(as('TL'), { title: 'Send the CVs', candidateId: CAND }),
      ).rejects.toThrow(
        new BadRequestException(
          'Only a follow-up can be linked to a candidate.',
        ),
      );
      expect(prisma.candidate.count).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('someone outside the scope is a 400 and nothing is written', async () => {
      prisma.user.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.create(as('TL'), { title: 'Send the CVs', assigneeId: OTHER }),
      ).rejects.toThrow(
        new BadRequestException(
          'You can give tasks only to yourself or someone in your team.',
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a follow-up goes only to a recruiter', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'TL',
      });
      await expect(
        service.create(as('TL'), {
          kind: 'FOLLOW_UP',
          title: 'Call back',
          dueDate: '2026-10-12',
        }),
      ).rejects.toThrow(
        new BadRequestException('Follow-ups can only go to a recruiter.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('a task outside the scope is a 404', async () => {
      prisma.task.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.update(as('RECRUITER'), TASK, { status: 'DONE' }),
      ).rejects.toThrow(new NotFoundException('This task was not found.'));
      expect(prisma.task.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ id: TASK }, { archivedAt: null }, recruiterScope] },
        }),
      );
    });

    it('the assignee may not change more than the status', async () => {
      existing({ assigneeId: ME, createdById: OTHER });
      await expect(
        service.update(as('RECRUITER'), TASK, { title: 'Something else' }),
      ).rejects.toThrow(
        new ForbiddenException(
          'You can only change the status of a task given to you.',
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a follow-up keeps its date', async () => {
      existing({ kind: 'FOLLOW_UP' });
      await expect(
        service.update(as('TL'), TASK, { dueDate: null }),
      ).rejects.toThrow(new BadRequestException('Choose when to follow up.'));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('links a follow-up to a visible candidate and clears the link with null (T-410)', async () => {
      existing({ kind: 'FOLLOW_UP' });
      await service.update(as('TL'), TASK, { candidateId: CAND });
      expect(prisma.candidate.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: CAND },
            { archivedAt: null },
            candidateWriteScope(as('TL')),
          ],
        },
      });
      expect(tx.task.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ candidateId: CAND }) as unknown,
        }),
      );

      prisma.candidate.count.mockClear();
      existing({ kind: 'FOLLOW_UP' });
      await service.update(as('TL'), TASK, { candidateId: null });
      expect(prisma.candidate.count).not.toHaveBeenCalled();
      expect(tx.task.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ candidateId: null }) as unknown,
        }),
      );
    });

    it('a candidate outside the scope, or on a plain task, is a 400 (T-410)', async () => {
      existing({ kind: 'FOLLOW_UP' });
      prisma.candidate.count.mockResolvedValueOnce(0);
      await expect(
        service.update(as('TL'), TASK, { candidateId: CAND }),
      ).rejects.toThrow(
        new BadRequestException('Choose a candidate you can see.'),
      );
      existing({ kind: 'TASK' });
      await expect(
        service.update(as('TL'), TASK, { candidateId: CAND }),
      ).rejects.toThrow(
        new BadRequestException(
          'Only a follow-up can be linked to a candidate.',
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('the assignee may not relink the candidate (T-410)', async () => {
      existing({ kind: 'FOLLOW_UP', assigneeId: ME, createdById: OTHER });
      await expect(
        service.update(as('RECRUITER'), TASK, { candidateId: CAND }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('marking it done stamps the completion time', async () => {
      existing({ assigneeId: ME, createdById: OTHER });
      await service.update(as('RECRUITER'), TASK, { status: 'DONE' });
      expect(tx.task.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: TASK, archivedAt: null, status: 'TODO' },
          data: {
            title: undefined,
            notes: undefined,
            dueDate: undefined,
            assigneeId: undefined,
            candidateId: undefined,
            status: 'DONE',
            completedAt: NOW,
          },
        }),
      );
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('reopening clears the completion time; the same status leaves it', async () => {
      existing({ status: 'DONE' });
      tx.task.findFirst.mockResolvedValueOnce({ status: 'DONE' });
      await service.update(as('TL'), TASK, { status: 'TODO' });
      expect(tx.task.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ completedAt: null }) as unknown,
        }),
      );
      existing({ status: 'DONE' });
      tx.task.findFirst.mockResolvedValueOnce({ status: 'DONE' });
      await service.update(as('TL'), TASK, { status: 'DONE' });
      expect(tx.task.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ completedAt: undefined }) as unknown,
        }),
      );
    });

    it('reassigning checks the new person and notifies them', async () => {
      existing();
      prisma.user.findFirst.mockResolvedValueOnce({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: NEW,
        role: 'RECRUITER',
      });
      tx.task.findUniqueOrThrow.mockResolvedValueOnce(row({ assigneeId: NEW }));
      await service.update(as('TL'), TASK, {
        assigneeId: NEW,
        dueDate: '2026-10-15',
      });
      expect(prisma.user.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ id: NEW }, { archivedAt: null }, tlPeople] },
        }),
      );
      expect(tx.task.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            assigneeId: NEW,
            dueDate: new Date('2026-10-15T00:00:00.000Z'),
          }) as unknown,
        }),
      );
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: NEW,
            kind: 'TASK_ASSIGNED',
            message: 'Deepa gave you a task: Send the CVs',
            taskId: TASK,
          },
        ],
      });
    });

    it('reassigning to someone outside the scope writes nothing', async () => {
      existing();
      prisma.user.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.update(as('TL'), TASK, { assigneeId: NEW }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('taking a task back for yourself notifies nobody', async () => {
      existing();
      prisma.user.findFirst.mockResolvedValueOnce({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'TL',
      });
      await service.update(as('TL'), TASK, { assigneeId: ME });
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('the same assignee again is not a reassignment', async () => {
      existing();
      await service.update(as('TL'), TASK, { assigneeId: OTHER });
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('a task archived before the write is a 404 and writes nothing', async () => {
      existing();
      tx.task.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.update(as('TL'), TASK, { title: 'New' }),
      ).rejects.toThrow(new NotFoundException('This task was not found.'));
      expect(tx.task.findFirst).toHaveBeenCalledWith({
        where: { id: TASK, archivedAt: null },
        select: { status: true },
      });
      expect(tx.task.updateMany).not.toHaveBeenCalled();
    });

    it('a task archived or changed during the write is a 409', async () => {
      existing();
      tx.task.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.update(as('TL'), TASK, { title: 'New' }),
      ).rejects.toThrow(
        new ConflictException(
          'This task was just changed. Reload and try again.',
        ),
      );
      expect(tx.task.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('completedAt follows the status read inside the transaction', async () => {
      existing({ status: 'TODO' });
      tx.task.findFirst.mockResolvedValueOnce({ status: 'DONE' });
      await service.update(as('TL'), TASK, { status: 'DONE' });
      expect(tx.task.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: TASK, archivedAt: null, status: 'DONE' },
          data: expect.objectContaining({ completedAt: undefined }) as unknown,
        }),
      );
    });
  });

  describe('archive', () => {
    it('the creator archives it', async () => {
      existing();
      const res = await service.archive(as('TL'), TASK);
      // Only while still active, so two archives at once can't overwrite the first time.
      expect(prisma.task.updateMany).toHaveBeenCalledWith({
        where: { id: TASK, archivedAt: null },
        data: { archivedAt: NOW },
      });
      expect(prisma.task.update).not.toHaveBeenCalled();
      expect(res.id).toBe(TASK);
    });

    it('the Owner may archive any task', async () => {
      existing({ createdById: OTHER });
      await service.archive(as('BOSS'), TASK);
      expect(prisma.task.updateMany).toHaveBeenCalledTimes(1);
    });

    it('a task archived in between (a second archive at once) is a 404 and is not re-read', async () => {
      existing();
      prisma.task.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(as('TL'), TASK)).rejects.toThrow(
        new NotFoundException('This task was not found.'),
      );
      expect(prisma.task.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('the assignee may not', async () => {
      existing({ assigneeId: ME, createdById: OTHER });
      await expect(service.archive(as('RECRUITER'), TASK)).rejects.toThrow(
        new ForbiddenException(
          'Only the person who created this task can remove it.',
        ),
      );
      expect(prisma.task.updateMany).not.toHaveBeenCalled();
    });

    it('a task outside the scope is a 404', async () => {
      prisma.task.findFirst.mockResolvedValueOnce(null);
      await expect(service.archive(as('TL'), TASK)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.task.updateMany).not.toHaveBeenCalled();
    });
  });
});
