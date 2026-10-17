import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { LeaveStatus, Role } from '@fa/shared';
import type { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  canCancelLeave,
  canDecideLeave,
  leaveAskedMessage,
  calendarDays,
  overBalanceMessage,
  leaveDecidedMessage,
  LeavesService,
} from './leaves.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const TYPE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const LEAVE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const as = (role: Role) => ({ id: ME, name: 'Deepa', role });

describe('canDecideLeave', () => {
  it('lets the Owner decide anyone’s leave, their own included', () => {
    expect(canDecideLeave(as('BOSS'), { id: OTHER, reportsToId: OTHER })).toBe(
      true,
    );
    expect(canDecideLeave(as('BOSS'), { id: ME, reportsToId: null })).toBe(
      true,
    );
  });

  it.each<Role>(['MANAGER', 'TL'])(
    'lets a %s decide only for a direct report',
    (role) => {
      expect(canDecideLeave(as(role), { id: OTHER, reportsToId: ME })).toBe(
        true,
      );
      expect(canDecideLeave(as(role), { id: OTHER, reportsToId: OTHER })).toBe(
        false,
      );
      expect(canDecideLeave(as(role), { id: ME, reportsToId: OTHER })).toBe(
        false,
      );
    },
  );
});

describe('canCancelLeave', () => {
  const leave = (status: LeaveStatus, startDate = '2026-10-20') => ({
    userId: ME,
    status,
    startDate,
  });

  it('lets the person cancel pending leave, or approved leave before it starts', () => {
    expect(
      canCancelLeave(
        as('RECRUITER'),
        leave('PENDING', '2026-10-01'),
        '2026-10-10',
      ),
    ).toBe(true);
    expect(
      canCancelLeave(as('RECRUITER'), leave('APPROVED'), '2026-10-10'),
    ).toBe(true);
  });

  it('refuses leave that has started, is closed, or is someone else’s', () => {
    expect(
      canCancelLeave(
        as('RECRUITER'),
        leave('APPROVED', '2026-10-10'),
        '2026-10-10',
      ),
    ).toBe(false);
    expect(
      canCancelLeave(as('RECRUITER'), leave('REJECTED'), '2026-10-10'),
    ).toBe(false);
    expect(
      canCancelLeave(as('RECRUITER'), leave('CANCELLED'), '2026-10-10'),
    ).toBe(false);
    expect(
      canCancelLeave(
        as('BOSS'),
        { ...leave('PENDING'), userId: OTHER },
        '2026-10-10',
      ),
    ).toBe(false);
  });
});

describe('calendarDays', () => {
  it('counts both the first and the last day', () => {
    const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
    expect(calendarDays(day('2026-10-20'), day('2026-10-20'))).toBe(1);
    expect(calendarDays(day('2026-10-28'), day('2026-11-03'))).toBe(7);
  });
});

describe('overBalanceMessage (T-419)', () => {
  const casual = { name: 'Casual', paid: true, yearlyAllowanceDays: 10 };

  it('lets a request that fits the allowance through', () => {
    expect(overBalanceMessage(casual, 8, 2, 2026)).toBeNull();
    expect(overBalanceMessage(casual, 0, 10, 2026)).toBeNull();
  });

  it('refuses one over the allowance with what is left', () => {
    expect(overBalanceMessage(casual, 8, 3, 2026)).toBe(
      'You have 2 of 10 days of Casual left for 2026, and this leave needs 3.',
    );
    expect(overBalanceMessage(casual, 12, 1, 2026)).toBe(
      'You have 0 of 10 days of Casual left for 2026, and this leave needs 1.',
    );
  });

  it('never refuses an unpaid type or a type with no cap', () => {
    expect(
      overBalanceMessage({ ...casual, paid: false }, 99, 99, 2026),
    ).toBeNull();
    expect(
      overBalanceMessage(
        { ...casual, yearlyAllowanceDays: null },
        99,
        99,
        2026,
      ),
    ).toBeNull();
  });
});

describe('leave notification sentences (T-418)', () => {
  it('tells the approver who asked, for which days and how many', () => {
    expect(leaveAskedMessage('Deepa', '2026-10-20', '2026-10-21', 2)).toBe(
      'Deepa asked for leave: 20 Oct 2026 to 21 Oct 2026 (2 days)',
    );
    expect(leaveAskedMessage('Deepa', '2026-10-20', '2026-10-20', 1)).toBe(
      'Deepa asked for leave: 20 Oct 2026 (1 day)',
    );
  });

  it('tells the person who decided, and the reason when there is one', () => {
    expect(
      leaveDecidedMessage(
        'Deepa',
        'APPROVED',
        '2026-10-20',
        '2026-10-20',
        null,
      ),
    ).toBe('Deepa approved your leave: 20 Oct 2026');
    expect(
      leaveDecidedMessage(
        'Deepa',
        'REJECTED',
        '2026-10-20',
        '2026-10-22',
        'Quarter end',
      ),
    ).toBe(
      'Deepa rejected your leave: 20 Oct 2026 to 22 Oct 2026. Quarter end',
    );
  });
});

describe('LeavesService', () => {
  const row = (status: LeaveStatus, userId = OTHER, reportsToId = ME) => ({
    id: LEAVE,
    code: 1,
    startDate: new Date('2026-10-20T00:00:00.000Z'),
    endDate: new Date('2026-10-21T00:00:00.000Z'),
    reason: 'Family function',
    days: 2,
    leaveType: {
      id: 'type-1',
      name: 'General',
      paid: true,
      yearlyAllowanceDays: null,
    },
    status,
    createdAt: new Date('2026-10-10T04:00:00.000Z'),
    user: { id: userId, name: 'Deepa', role: 'RECRUITER', reportsToId },
    statusChanges: [],
  });

  function service(found: ReturnType<typeof row> | null) {
    const prisma = {
      leaveRequest: { findFirst: vi.fn().mockResolvedValue(found) },
      $transaction: vi.fn(),
    };
    return {
      leaves: new LeavesService(
        prisma as unknown as PrismaService,
        {} as unknown as LeavePolicyService,
      ),
      prisma,
    };
  }

  it('refuses dates in the wrong order or a request over 31 days (400)', async () => {
    const { leaves, prisma } = service(null);
    await expect(
      leaves.create(as('RECRUITER'), {
        leaveTypeId: TYPE,
        startDate: '2026-10-21',
        endDate: '2026-10-20',
        reason: 'x',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      leaves.create(as('RECRUITER'), {
        leaveTypeId: TYPE,
        startDate: '2026-10-01',
        endDate: '2026-11-01',
        reason: 'x',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a TL deciding their own leave (403)', async () => {
    const { leaves } = service(row('PENDING', ME, OTHER));
    await expect(
      leaves.decide(as('TL'), LEAVE, 'APPROVED', null),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses deciding leave that is no longer pending (409)', async () => {
    const { leaves, prisma } = service(row('APPROVED'));
    await expect(
      leaves.decide(as('TL'), LEAVE, 'REJECTED', 'No'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses cancelling someone else’s leave (403)', async () => {
    const { leaves } = service(row('PENDING'));
    await expect(leaves.cancel(as('TL'), LEAVE, null)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
