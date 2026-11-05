import { NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { AssignRequirementDto } from './dto/assign-requirement.dto.js';
import type { CreateRequirementDto } from './dto/create-requirement.dto.js';
import type { ListRequirementsQuery } from './dto/list-requirements.query.js';
import type { UpdateRequirementDto } from './dto/update-requirement.dto.js';
import { RequirementsController } from './requirements.controller.js';
import type { RequirementsService } from './requirements.service.js';

const deepa: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'TL',
  reportsToId: null,
};

const REQUIREMENT_ID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
const ASSIGNEE_ID = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';

describe('RequirementsController', () => {
  let requirements: Record<string, ReturnType<typeof vi.fn>>;
  let controller: RequirementsController;

  beforeEach(() => {
    requirements = {
      list: vi.fn(),
      findOne: vi.fn(),
      assignmentChanges: vi.fn(),
      changes: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      archive: vi.fn(),
      assign: vi.fn(),
      unassign: vi.fn(),
    };
    controller = new RequirementsController(
      requirements as unknown as RequirementsService,
    );
  });

  it('list passes the signed-in user and the query', async () => {
    const page = { items: [], total: 0 };
    requirements.list.mockResolvedValue(page);
    const query = {
      page: 1,
      pageSize: 20,
      status: 'OPEN',
    } as ListRequirementsQuery;

    await expect(controller.list(deepa, query)).resolves.toBe(page);
    expect(requirements.list).toHaveBeenCalledWith(deepa, query);
  });

  it('findOne passes the user and the parsed requirement id', async () => {
    requirements.findOne.mockResolvedValue({ id: REQUIREMENT_ID });

    await expect(controller.findOne(deepa, REQUIREMENT_ID)).resolves.toEqual({
      id: REQUIREMENT_ID,
    });
    expect(requirements.findOne).toHaveBeenCalledWith(deepa, REQUIREMENT_ID);
  });

  it('assignmentChanges passes the user, requirement id and pagination query', async () => {
    const page = { items: [], total: 0 };
    requirements.assignmentChanges.mockResolvedValue(page);
    const query = { page: 1, pageSize: 10 } as PaginationQuery;

    await expect(
      controller.assignmentChanges(deepa, REQUIREMENT_ID, query),
    ).resolves.toBe(page);
    expect(requirements.assignmentChanges).toHaveBeenCalledWith(
      deepa,
      REQUIREMENT_ID,
      query,
    );
  });

  it('changes passes the user, requirement id and pagination query', async () => {
    const page = { items: [], total: 0 };
    requirements.changes.mockResolvedValue(page);
    const query = { page: 2, pageSize: 10 } as PaginationQuery;

    await expect(
      controller.changes(deepa, REQUIREMENT_ID, query),
    ).resolves.toBe(page);
    expect(requirements.changes).toHaveBeenCalledWith(
      deepa,
      REQUIREMENT_ID,
      query,
    );
  });

  it('create passes the user and the body to the service', async () => {
    const body = {
      title: 'Backend engineer',
    } as unknown as CreateRequirementDto;
    requirements.create.mockResolvedValue({ id: REQUIREMENT_ID });

    await expect(controller.create(deepa, body)).resolves.toEqual({
      id: REQUIREMENT_ID,
    });
    expect(requirements.create).toHaveBeenCalledWith(deepa, body);
  });

  it('update passes the user, requirement id and body', async () => {
    const body = { openings: 3 } as unknown as UpdateRequirementDto;
    requirements.update.mockResolvedValue({ id: REQUIREMENT_ID, openings: 3 });

    await expect(
      controller.update(deepa, REQUIREMENT_ID, body),
    ).resolves.toEqual({ id: REQUIREMENT_ID, openings: 3 });
    expect(requirements.update).toHaveBeenCalledWith(
      deepa,
      REQUIREMENT_ID,
      body,
    );
  });

  it('archive passes the user and the requirement id', async () => {
    requirements.archive.mockResolvedValue({
      id: REQUIREMENT_ID,
      archivedAt: 'now',
    });

    await expect(controller.archive(deepa, REQUIREMENT_ID)).resolves.toEqual({
      id: REQUIREMENT_ID,
      archivedAt: 'now',
    });
    expect(requirements.archive).toHaveBeenCalledWith(deepa, REQUIREMENT_ID);
  });

  it('assign passes the assignee id from the body', async () => {
    const body: AssignRequirementDto = { userId: ASSIGNEE_ID };
    requirements.assign.mockResolvedValue({ id: REQUIREMENT_ID });

    await expect(
      controller.assign(deepa, REQUIREMENT_ID, body),
    ).resolves.toEqual({ id: REQUIREMENT_ID });
    expect(requirements.assign).toHaveBeenCalledWith(
      deepa,
      REQUIREMENT_ID,
      body,
    );
  });

  it('unassign passes the requirement id and the person id from the URL', async () => {
    requirements.unassign.mockResolvedValue({ id: REQUIREMENT_ID });

    await expect(
      controller.unassign(deepa, REQUIREMENT_ID, ASSIGNEE_ID),
    ).resolves.toEqual({ id: REQUIREMENT_ID });
    expect(requirements.unassign).toHaveBeenCalledWith(
      deepa,
      REQUIREMENT_ID,
      ASSIGNEE_ID,
    );
  });

  it('propagates a service error unchanged', async () => {
    const error = new NotFoundException('Not found or outside your scope.');
    requirements.findOne.mockRejectedValue(error);

    await expect(controller.findOne(deepa, REQUIREMENT_ID)).rejects.toBe(error);
  });

  it('is open to the four lead-and-recruiter roles at class level, with narrower routes for writes and the logs', () => {
    const roles = (handler: unknown) =>
      Reflect.getMetadata(ROLES_KEY, handler as object) as unknown;

    expect(Reflect.getMetadata(ROLES_KEY, RequirementsController)).toEqual([
      'BOSS',
      'MANAGER',
      'TL',
      'RECRUITER',
    ]);
    expect(roles(RequirementsController.prototype.list)).toBeUndefined();
    expect(roles(RequirementsController.prototype.findOne)).toBeUndefined();
    expect(roles(RequirementsController.prototype.assignmentChanges)).toEqual([
      'BOSS',
      'MANAGER',
      'TL',
    ]);
    expect(roles(RequirementsController.prototype.changes)).toEqual([
      'BOSS',
      'MANAGER',
      'TL',
    ]);
    for (const handler of [
      RequirementsController.prototype.create,
      RequirementsController.prototype.update,
      RequirementsController.prototype.archive,
    ]) {
      expect(roles(handler)).toEqual(['BOSS', 'MANAGER']);
    }
    for (const handler of [
      RequirementsController.prototype.assign,
      RequirementsController.prototype.unassign,
    ]) {
      expect(roles(handler)).toEqual(['BOSS', 'MANAGER', 'TL']);
    }
  });
});
