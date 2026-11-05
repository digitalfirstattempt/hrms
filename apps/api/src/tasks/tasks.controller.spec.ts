import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { CreateTaskDto } from './dto/create-task.dto.js';
import type { ListTasksQuery } from './dto/list-tasks.query.js';
import type { UpdateTaskDto } from './dto/update-task.dto.js';
import { TasksController } from './tasks.controller.js';
import type { TasksService } from './tasks.service.js';

const tl: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'TL',
  reportsToId: null,
};

const taskId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('TasksController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: TasksController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      assignees: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: taskId }),
      update: vi.fn().mockResolvedValue({ id: taskId, status: 'DONE' }),
      archive: vi.fn().mockResolvedValue({ id: taskId, archivedAt: 'now' }),
    };
    controller = new TasksController(service as unknown as TasksService);
  });

  it('list passes the session user and query to the service', async () => {
    const query = { page: 1, pageSize: 20 } as ListTasksQuery;
    const page = await controller.list(tl, query);
    expect(service.list).toHaveBeenCalledWith(tl, query);
    expect(page).toEqual({ items: [] });
  });

  it('assignees passes the session user and pagination query, not the task list', async () => {
    const query = { page: 1, pageSize: 50 } as PaginationQuery;
    const page = await controller.assignees(tl, query);
    expect(service.assignees).toHaveBeenCalledWith(tl, query);
    expect(service.list).not.toHaveBeenCalled();
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      title: 'Call Deepa',
      assigneeId: 'u-2',
    } as unknown as CreateTaskDto;
    const result = await controller.create(tl, body);
    expect(service.create).toHaveBeenCalledWith(tl, body);
    expect(result).toEqual({ id: taskId });
  });

  it('create propagates an assignee outside the team', async () => {
    service.create.mockRejectedValue(new Error('outside your team'));
    await expect(
      controller.create(tl, {} as unknown as CreateTaskDto),
    ).rejects.toThrow('outside your team');
  });

  it('update passes the session user, parsed id and body to the service', async () => {
    const body = { status: 'DONE' } as unknown as UpdateTaskDto;
    const result = await controller.update(tl, taskId, body);
    expect(service.update).toHaveBeenCalledWith(tl, taskId, body);
    expect(result).toEqual({ id: taskId, status: 'DONE' });
  });

  it('update propagates a 403 for a non-creator editing fields', async () => {
    service.update.mockRejectedValue(new Error('only the creator edits'));
    await expect(
      controller.update(tl, taskId, {} as unknown as UpdateTaskDto),
    ).rejects.toThrow('only the creator edits');
  });

  it('archive passes the session user and parsed id to the service', async () => {
    const result = await controller.archive(tl, taskId);
    expect(service.archive).toHaveBeenCalledWith(tl, taskId);
    expect(result).toEqual({ id: taskId, archivedAt: 'now' });
  });
});
