import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { SALARY_ROLES } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { CreateEmployeeDto } from './dto/create-employee.dto.js';
import type { ListEmployeesQuery } from './dto/list-employees.query.js';
import type { SetSalaryDto } from './dto/set-salary.dto.js';
import type { UpdateEmployeeDto } from './dto/update-employee.dto.js';
import { EmployeesController } from './employees.controller.js';
import type { EmployeesService } from './employees.service.js';

const deepa: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'MANAGER',
  reportsToId: null,
};

const PERSON_ID = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';

describe('EmployeesController', () => {
  let employees: Record<string, ReturnType<typeof vi.fn>>;
  let controller: EmployeesController;

  beforeEach(() => {
    employees = {
      list: vi.fn(),
      orgTree: vi.fn(),
      salaryRule: vi.fn(),
      findOne: vi.fn(),
      changes: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      setSalary: vi.fn(),
      archive: vi.fn(),
    };
    controller = new EmployeesController(
      employees as unknown as EmployeesService,
    );
  });

  it('list passes the signed-in user and the query', async () => {
    const page = { items: [], total: 0 };
    employees.list.mockResolvedValue(page);
    const query = {
      page: 1,
      pageSize: 20,
      archived: false,
    } as ListEmployeesQuery;

    await expect(controller.list(deepa, query)).resolves.toBe(page);
    expect(employees.list).toHaveBeenCalledWith(deepa, query);
  });

  it('orgTree returns the service tree without a user', async () => {
    const tree = [{ id: PERSON_ID, name: 'Deepa', children: [] }];
    employees.orgTree.mockResolvedValue(tree);

    await expect(controller.orgTree()).resolves.toBe(tree);
    expect(employees.orgTree).toHaveBeenCalledWith();
  });

  it('salaryRule returns the rule the service reports', async () => {
    const rule = { accountsMayTarget: false };
    employees.salaryRule.mockResolvedValue(rule);

    await expect(controller.salaryRule()).resolves.toBe(rule);
    expect(employees.salaryRule).toHaveBeenCalledWith();
  });

  it('findOne passes the user and the parsed person id', async () => {
    employees.findOne.mockResolvedValue({ id: PERSON_ID, name: 'Deepa' });

    await expect(controller.findOne(deepa, PERSON_ID)).resolves.toEqual({
      id: PERSON_ID,
      name: 'Deepa',
    });
    expect(employees.findOne).toHaveBeenCalledWith(deepa, PERSON_ID);
  });

  it("findOne propagates a 404 for a person outside the caller's reach", async () => {
    const error = new NotFoundException('Not found.');
    employees.findOne.mockRejectedValue(error);

    await expect(controller.findOne(deepa, PERSON_ID)).rejects.toBe(error);
  });

  it('changes passes the user, person id and pagination query', async () => {
    const page = { items: [], total: 0 };
    employees.changes.mockResolvedValue(page);
    const query = { page: 2, pageSize: 10 } as PaginationQuery;

    await expect(controller.changes(deepa, PERSON_ID, query)).resolves.toBe(
      page,
    );
    expect(employees.changes).toHaveBeenCalledWith(deepa, PERSON_ID, query);
  });

  it('create passes the user and the body to the service', async () => {
    const body = {
      name: 'Deepa',
      email: 'new@example.com',
    } as unknown as CreateEmployeeDto;
    employees.create.mockResolvedValue({ id: PERSON_ID });

    await expect(controller.create(deepa, body)).resolves.toEqual({
      id: PERSON_ID,
    });
    expect(employees.create).toHaveBeenCalledWith(deepa, body);
  });

  it('update passes the user, person id and body', async () => {
    const body = {
      designation: 'Senior recruiter',
    } as unknown as UpdateEmployeeDto;
    employees.update.mockResolvedValue({ id: PERSON_ID });

    await expect(controller.update(deepa, PERSON_ID, body)).resolves.toEqual({
      id: PERSON_ID,
    });
    expect(employees.update).toHaveBeenCalledWith(deepa, PERSON_ID, body);
  });

  it('setSalary passes the user, person id and the amount in paise', async () => {
    const body = { salaryPaise: 5_000_000 } as unknown as SetSalaryDto;
    employees.setSalary.mockResolvedValue({
      id: PERSON_ID,
      salaryPaise: 5_000_000,
    });

    await expect(controller.setSalary(deepa, PERSON_ID, body)).resolves.toEqual(
      {
        id: PERSON_ID,
        salaryPaise: 5_000_000,
      },
    );
    expect(employees.setSalary).toHaveBeenCalledWith(deepa, PERSON_ID, body);
  });

  it('setSalary propagates a refusal from the salary rule', async () => {
    const error = new ForbiddenException('Only the Owner and Accounts.');
    employees.setSalary.mockRejectedValue(error);

    await expect(
      controller.setSalary(deepa, PERSON_ID, {
        salaryPaise: 1,
      } as unknown as SetSalaryDto),
    ).rejects.toBe(error);
  });

  it('archive passes the user and the person id', async () => {
    employees.archive.mockResolvedValue({ id: PERSON_ID, archivedAt: 'now' });

    await expect(controller.archive(deepa, PERSON_ID)).resolves.toEqual({
      id: PERSON_ID,
      archivedAt: 'now',
    });
    expect(employees.archive).toHaveBeenCalledWith(deepa, PERSON_ID);
  });

  it('limits salary writes to the salary roles and the log, create, edit and archive to the Owner and Managers', () => {
    const roles = (handler: unknown) =>
      Reflect.getMetadata(ROLES_KEY, handler as object) as unknown;

    expect(roles(EmployeesController.prototype.setSalary)).toEqual([
      ...SALARY_ROLES,
    ]);
    expect(roles(EmployeesController.prototype.salaryRule)).toEqual([
      ...SALARY_ROLES,
    ]);
    expect(roles(EmployeesController.prototype.changes)).toEqual([
      'BOSS',
      'MANAGER',
    ]);
    for (const handler of [
      EmployeesController.prototype.create,
      EmployeesController.prototype.update,
      EmployeesController.prototype.archive,
    ]) {
      expect(roles(handler)).toEqual(['BOSS', 'MANAGER']);
    }
    for (const handler of [
      EmployeesController.prototype.list,
      EmployeesController.prototype.orgTree,
      EmployeesController.prototype.findOne,
    ]) {
      expect(roles(handler)).toBeUndefined();
    }
  });
});
