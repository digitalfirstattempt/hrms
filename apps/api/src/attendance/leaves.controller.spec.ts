import { ConflictException } from '@nestjs/common';
import { ATTENDANCE_LEAD_ROLES } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { CreateLeaveDto } from './dto/create-leave.dto.js';
import type { ListLeavesQuery } from './dto/list-leaves.query.js';
import { LeavesController } from './leaves.controller.js';
import type { LeavesService } from './leaves.service.js';

const deepa: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'TL',
  reportsToId: null,
};

const LEAVE_ID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

describe('LeavesController', () => {
  let leaves: Record<string, ReturnType<typeof vi.fn>>;
  let controller: LeavesController;

  beforeEach(() => {
    leaves = {
      list: vi.fn(),
      balances: vi.fn(),
      create: vi.fn(),
      decide: vi.fn(),
      cancel: vi.fn(),
    };
    controller = new LeavesController(leaves as unknown as LeavesService);
  });

  it('list passes the signed-in user and the query to the service', async () => {
    const page = { items: [], total: 0 };
    leaves.list.mockResolvedValue(page);
    const query = { page: 1, pageSize: 20, toDecide: true } as ListLeavesQuery;

    await expect(controller.list(deepa, query)).resolves.toBe(page);
    expect(leaves.list).toHaveBeenCalledWith(deepa, query);
  });

  it('balances passes the signed-in user and the pagination query', async () => {
    const page = { items: [], total: 0 };
    leaves.balances.mockResolvedValue(page);
    const query = { page: 3, pageSize: 10 } as PaginationQuery;

    await expect(controller.balances(deepa, query)).resolves.toBe(page);
    expect(leaves.balances).toHaveBeenCalledWith(deepa, query);
  });

  it('create passes the requester, never a user id from the body', async () => {
    const body = {
      startDate: '2026-11-10',
      endDate: '2026-11-11',
      reason: 'Family event',
    } as unknown as CreateLeaveDto;
    leaves.create.mockResolvedValue({ id: LEAVE_ID, status: 'PENDING' });

    await expect(controller.create(deepa, body)).resolves.toEqual({
      id: LEAVE_ID,
      status: 'PENDING',
    });
    expect(leaves.create).toHaveBeenCalledWith(deepa, body);
  });

  it('approve passes APPROVED and the note when one is given', async () => {
    leaves.decide.mockResolvedValue({ id: LEAVE_ID, status: 'APPROVED' });

    await expect(
      controller.approve(deepa, LEAVE_ID, { note: 'Enjoy' }),
    ).resolves.toEqual({ id: LEAVE_ID, status: 'APPROVED' });
    expect(leaves.decide).toHaveBeenCalledWith(
      deepa,
      LEAVE_ID,
      'APPROVED',
      'Enjoy',
    );
  });

  it('approve passes null for the note when none is given', async () => {
    leaves.decide.mockResolvedValue({ id: LEAVE_ID, status: 'APPROVED' });

    await controller.approve(deepa, LEAVE_ID, {});
    expect(leaves.decide).toHaveBeenCalledWith(
      deepa,
      LEAVE_ID,
      'APPROVED',
      null,
    );
  });

  it('reject passes REJECTED and the required reason', async () => {
    leaves.decide.mockResolvedValue({ id: LEAVE_ID, status: 'REJECTED' });

    await expect(
      controller.reject(deepa, LEAVE_ID, { note: 'Team is short that week.' }),
    ).resolves.toEqual({ id: LEAVE_ID, status: 'REJECTED' });
    expect(leaves.decide).toHaveBeenCalledWith(
      deepa,
      LEAVE_ID,
      'REJECTED',
      'Team is short that week.',
    );
  });

  it('cancel passes the note when one is given', async () => {
    leaves.cancel.mockResolvedValue({ id: LEAVE_ID, status: 'CANCELLED' });

    await expect(
      controller.cancel(deepa, LEAVE_ID, { note: 'Plans changed' }),
    ).resolves.toEqual({ id: LEAVE_ID, status: 'CANCELLED' });
    expect(leaves.cancel).toHaveBeenCalledWith(
      deepa,
      LEAVE_ID,
      'Plans changed',
    );
  });

  it('cancel passes null for the note when none is given', async () => {
    leaves.cancel.mockResolvedValue({ id: LEAVE_ID, status: 'CANCELLED' });

    await controller.cancel(deepa, LEAVE_ID, {});
    expect(leaves.cancel).toHaveBeenCalledWith(deepa, LEAVE_ID, null);
  });

  it('propagates a service error unchanged', async () => {
    const error = new ConflictException('No longer pending.');
    leaves.decide.mockRejectedValue(error);

    await expect(controller.approve(deepa, LEAVE_ID, {})).rejects.toBe(error);
  });

  it('lets only the leads decide leave, and leaves the other routes open to every signed-in role', () => {
    const roles = (handler: unknown) =>
      Reflect.getMetadata(ROLES_KEY, handler as object) as unknown;

    expect(roles(LeavesController.prototype.approve)).toEqual([
      ...ATTENDANCE_LEAD_ROLES,
    ]);
    expect(roles(LeavesController.prototype.reject)).toEqual([
      ...ATTENDANCE_LEAD_ROLES,
    ]);
    expect(roles(LeavesController.prototype.list)).toBeUndefined();
    expect(roles(LeavesController.prototype.balances)).toBeUndefined();
    expect(roles(LeavesController.prototype.create)).toBeUndefined();
    expect(roles(LeavesController.prototype.cancel)).toBeUndefined();
  });
});
