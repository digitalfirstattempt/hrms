import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { CreateExpenseDto } from './dto/create-expense.dto.js';
import type {
  ApproveExpenseDto,
  RejectExpenseDto,
} from './dto/decide-expense.dto.js';
import type { ListExpensesQuery } from './dto/list-expenses.query.js';
import { ExpensesController } from './expenses.controller.js';
import type { ExpensesService } from './expenses.service.js';

const accounts: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'ACCOUNTS',
  reportsToId: null,
};

const EXPENSE_ID = '4a3b2c1d-0e9f-4a8b-9c7d-6e5f4a3b2c1d';

const reflector = new Reflector();

/** The roles a route answers to: its own `@Roles`, else the controller's. */
function rolesFor(route: keyof ExpensesController): Role[] | undefined {
  return reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
    ExpensesController.prototype[route],
    ExpensesController,
  ]);
}

function makeService() {
  return {
    list: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    decide: vi.fn(),
  };
}

describe('ExpensesController', () => {
  let service: ReturnType<typeof makeService>;

  function controller() {
    return new ExpensesController(service as unknown as ExpensesService);
  }

  beforeEach(() => {
    service = makeService();
  });

  it('lets Owner, Manager and Accounts read and log expenses', () => {
    for (const route of ['list', 'findOne', 'create'] as const) {
      expect(rolesFor(route)).toEqual(['BOSS', 'MANAGER', 'ACCOUNTS']);
    }
  });

  it('lets only Owner and Manager approve or reject', () => {
    expect(rolesFor('approve')).toEqual(['BOSS', 'MANAGER']);
    expect(rolesFor('reject')).toEqual(['BOSS', 'MANAGER']);
  });

  it('list passes the caller and the query and returns the page', async () => {
    const page = { items: [], total: 0, page: 1, pageSize: 20 };
    const query = { status: 'PENDING', page: 1 } as ListExpensesQuery;
    service.list.mockResolvedValue(page);

    await expect(controller().list(accounts, query)).resolves.toBe(page);
    expect(service.list).toHaveBeenCalledWith(accounts, query);
  });

  it('findOne passes the caller and the parsed id', async () => {
    const expense = { id: EXPENSE_ID, title: 'Courier' };
    service.findOne.mockResolvedValue(expense);

    await expect(controller().findOne(accounts, EXPENSE_ID)).resolves.toBe(
      expense,
    );
    expect(service.findOne).toHaveBeenCalledWith(accounts, EXPENSE_ID);
  });

  it('create passes the caller and the body, so the submitter is the caller', async () => {
    const body = {
      title: 'Courier',
      category: 'TRAVEL',
      amountPaise: 45000,
      spentOn: '2026-11-02',
    } as unknown as CreateExpenseDto;
    const created = {
      id: EXPENSE_ID,
      status: 'PENDING',
      submittedBy: accounts.id,
    };
    service.create.mockResolvedValue(created);

    await expect(controller().create(accounts, body)).resolves.toBe(created);
    expect(service.create).toHaveBeenCalledWith(accounts, body);
  });

  it('approve passes APPROVED with the note from the body', async () => {
    const approved = { id: EXPENSE_ID, status: 'APPROVED' };
    const body = { note: 'Receipt checked' } as ApproveExpenseDto;
    service.decide.mockResolvedValue(approved);

    await expect(
      controller().approve(accounts, EXPENSE_ID, body),
    ).resolves.toBe(approved);
    expect(service.decide).toHaveBeenCalledWith(
      accounts,
      EXPENSE_ID,
      'APPROVED',
      'Receipt checked',
    );
  });

  it('approve sends a null note when the body has none', async () => {
    service.decide.mockResolvedValue({ id: EXPENSE_ID, status: 'APPROVED' });

    await controller().approve(accounts, EXPENSE_ID, {} as ApproveExpenseDto);
    expect(service.decide).toHaveBeenCalledWith(
      accounts,
      EXPENSE_ID,
      'APPROVED',
      null,
    );
  });

  it('approve sends a null note when the body note is null', async () => {
    service.decide.mockResolvedValue({ id: EXPENSE_ID, status: 'APPROVED' });

    await controller().approve(accounts, EXPENSE_ID, {
      note: null,
    } as ApproveExpenseDto);
    expect(service.decide).toHaveBeenCalledWith(
      accounts,
      EXPENSE_ID,
      'APPROVED',
      null,
    );
  });

  it('reject passes REJECTED with the reason from the body', async () => {
    const rejected = { id: EXPENSE_ID, status: 'REJECTED' };
    const body = { note: 'Missing bill' } as RejectExpenseDto;
    service.decide.mockResolvedValue(rejected);

    await expect(controller().reject(accounts, EXPENSE_ID, body)).resolves.toBe(
      rejected,
    );
    expect(service.decide).toHaveBeenCalledWith(
      accounts,
      EXPENSE_ID,
      'REJECTED',
      'Missing bill',
    );
  });

  it('propagates a 409 when the expense was already decided', async () => {
    const conflict = new Error('Already approved or rejected.');
    service.decide.mockRejectedValue(conflict);

    await expect(
      controller().approve(accounts, EXPENSE_ID, {} as ApproveExpenseDto),
    ).rejects.toBe(conflict);
  });
});
