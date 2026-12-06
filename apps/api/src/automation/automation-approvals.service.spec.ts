import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import { AutomationApprovalsService } from './automation-approvals.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = 'user-1';
const CREATOR = 'owner-1';
const caller = (role: Role, id = ME) => ({
  id,
  name: 'Deepa',
  role,
  agencyId: AGENCY,
});

const row = (over: Record<string, unknown> = {}) => ({
  id: 'appr-1',
  title: 'Approve the offer',
  approverId: ME,
  status: 'PENDING',
  note: null,
  decidedAt: null,
  createdAt: new Date('2026-12-05T04:00:00Z'),
  rule: { name: 'Deepa rule', createdById: CREATOR },
  approver: { name: 'Deepa Approver' },
  ...over,
});

function setup() {
  const tx = {
    automationApproval: {
      findFirst: vi.fn().mockResolvedValue({ id: 'appr-1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
    },
  };
  const prisma = {
    $transaction: vi.fn((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => unknown)(tx),
    ),
    automationApproval: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  return {
    service: new AutomationApprovalsService(prisma as never),
    prisma,
    tx,
  };
}

const query = (over: object = {}) =>
  ({ page: 3, pageSize: 5, ...over }) as never;

beforeEach(() => {
  vi.mocked(createNotifications).mockReset().mockResolvedValue(1);
});

describe('AutomationApprovalsService.list', () => {
  it('shows the Owner every approval of the agency’s rules, with no approver filter', async () => {
    const { service, prisma } = setup();
    await service.list(caller('BOSS'), query());
    const where = { rule: { createdBy: { agencyId: AGENCY } } };
    expect(prisma.automationApproval.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        skip: 10,
        take: 5,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    );
    expect(prisma.automationApproval.count).toHaveBeenCalledWith({ where });
  });

  it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'shows a %s only the approvals addressed to them',
    async (role) => {
      const { service, prisma } = setup();
      await service.list(caller(role), query());
      const where = { approverId: ME };
      expect(prisma.automationApproval.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(prisma.automationApproval.count).toHaveBeenCalledWith({ where });
    },
  );

  it('adds the status filter only when given, for both kinds of caller', async () => {
    const { service, prisma } = setup();
    await service.list(caller('BOSS'), query({ status: 'PENDING' }));
    expect(prisma.automationApproval.count).toHaveBeenLastCalledWith({
      where: { rule: { createdBy: { agencyId: AGENCY } }, status: 'PENDING' },
    });
    await service.list(caller('TL'), query({ status: 'REJECTED' }));
    expect(prisma.automationApproval.count).toHaveBeenLastCalledWith({
      where: { approverId: ME, status: 'REJECTED' },
    });
    await service.list(caller('TL'), query());
    expect(
      prisma.automationApproval.count.mock.calls.at(-1)?.[0].where,
    ).not.toHaveProperty('status');
  });

  it('maps each row, with decidedAt null before a decision, and echoes the page', async () => {
    const { service, prisma } = setup();
    prisma.automationApproval.findMany.mockResolvedValue([
      row(),
      row({
        id: 'appr-2',
        status: 'APPROVED',
        note: 'Fine',
        decidedAt: new Date('2026-12-05T06:00:00Z'),
      }),
    ]);
    prisma.automationApproval.count.mockResolvedValue(12);
    const page = await service.list(caller('BOSS'), query());
    expect(page).toMatchObject({ total: 12, page: 3, pageSize: 5 });
    expect(page.items[0]).toEqual({
      id: 'appr-1',
      title: 'Approve the offer',
      ruleName: 'Deepa rule',
      approverName: 'Deepa Approver',
      approverId: ME,
      status: 'PENDING',
      note: null,
      decidedAt: null,
      createdAt: '2026-12-05T04:00:00.000Z',
    });
    expect(page.items[1]).toMatchObject({
      note: 'Fine',
      decidedAt: '2026-12-05T06:00:00.000Z',
    });
  });

  it('returns an empty page past the end', async () => {
    const { service } = setup();
    await expect(
      service.list(caller('BOSS'), query({ page: 9999 })),
    ).resolves.toEqual({ items: [], total: 0, page: 9999, pageSize: 5 });
  });
});

describe('AutomationApprovalsService.decide', () => {
  it.each<Role>(['BOSS', 'MANAGER'])(
    'gives 404 for an approval addressed to someone else, even to a %s',
    async (role) => {
      const { service, tx } = setup();
      tx.automationApproval.findFirst.mockResolvedValue(null);
      await expect(
        service.decide(caller(role), 'appr-1', { approve: true }),
      ).rejects.toThrow(NotFoundException);
      expect(tx.automationApproval.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'appr-1',
          approverId: ME,
          rule: { createdBy: { agencyId: AGENCY } },
        },
        select: { id: true },
      });
      expect(tx.automationApproval.updateMany).not.toHaveBeenCalled();
      expect(createNotifications).not.toHaveBeenCalled();
    },
  );

  it('uses the sentence "Approval not found." for the 404', async () => {
    const { service, tx } = setup();
    tx.automationApproval.findFirst.mockResolvedValue(null);
    await expect(
      service.decide(caller('TL'), 'x', { approve: false }),
    ).rejects.toThrow('Approval not found.');
  });

  it('gives 409 when it was already decided, and tells nobody', async () => {
    const { service, tx } = setup();
    tx.automationApproval.updateMany.mockResolvedValue({ count: 0 });
    const error = await service
      .decide(caller('TL'), 'appr-1', { approve: true })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).toBe(
      'Someone already decided this approval.',
    );
    expect(createNotifications).not.toHaveBeenCalled();
    expect(tx.automationApproval.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('approve sets APPROVED, a null note when none is given, and only touches a PENDING row', async () => {
    const { service, tx } = setup();
    await service.decide(caller('TL'), 'appr-1', { approve: true });
    const call = tx.automationApproval.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({
      id: 'appr-1',
      approverId: ME,
      status: 'PENDING',
      rule: { createdBy: { agencyId: AGENCY } },
    });
    expect(call.data).toMatchObject({ status: 'APPROVED', note: null });
    expect(call.data.decidedAt).toBeInstanceOf(Date);
  });

  it('reject sets REJECTED with the note', async () => {
    const { service, tx } = setup();
    await service.decide(caller('TL'), 'appr-1', {
      approve: false,
      note: 'Too costly',
    });
    expect(
      tx.automationApproval.updateMany.mock.calls[0][0].data,
    ).toMatchObject({ status: 'REJECTED', note: 'Too costly' });
  });

  it.each([
    [true, 'approved'],
    [false, 'rejected'],
  ])(
    'tells the rule creator when approve is %s ("%s")',
    async (approve, word) => {
      const { service, tx } = setup();
      tx.automationApproval.findUniqueOrThrow.mockResolvedValue(row());
      await service.decide(caller('TL'), 'appr-1', { approve });
      expect(createNotifications).toHaveBeenCalledWith(tx, [
        {
          userId: CREATOR,
          kind: 'AUTOMATION_APPROVAL_DECIDED',
          message: `Deepa ${word}: Approve the offer`,
        },
      ]);
    },
  );

  it('tells nobody when the approver is the rule creator, and still returns the decision', async () => {
    const { service, tx } = setup();
    tx.automationApproval.findUniqueOrThrow.mockResolvedValue(
      row({
        approverId: CREATOR,
        rule: { name: 'Deepa rule', createdById: CREATOR },
      }),
    );
    const result = await service.decide(caller('BOSS', CREATOR), 'appr-1', {
      approve: true,
    });
    expect(createNotifications).not.toHaveBeenCalled();
    expect(result.id).toBe('appr-1');
  });

  it('returns the decided row mapped to the response', async () => {
    const { service, tx } = setup();
    tx.automationApproval.findUniqueOrThrow.mockResolvedValue(
      row({
        status: 'APPROVED',
        note: 'Go',
        decidedAt: new Date('2026-12-06T01:00:00Z'),
      }),
    );
    await expect(
      service.decide(caller('TL'), 'appr-1', { approve: true, note: 'Go' }),
    ).resolves.toMatchObject({
      status: 'APPROVED',
      note: 'Go',
      decidedAt: '2026-12-06T01:00:00.000Z',
      approverName: 'Deepa Approver',
      ruleName: 'Deepa rule',
    });
    expect(tx.automationApproval.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'appr-1' },
      select: expect.any(Object),
    });
  });
});

describe('AutomationApprovalsService.decide ordering and notes (T-871)', () => {
  it('checks, writes, re-reads and only then notifies, all in one transaction', async () => {
    const { service, prisma, tx } = setup();
    const order: string[] = [];
    tx.automationApproval.findFirst.mockImplementation(() => {
      order.push('find');
      return Promise.resolve({ id: 'appr-1' });
    });
    tx.automationApproval.updateMany.mockImplementation(() => {
      order.push('write');
      return Promise.resolve({ count: 1 });
    });
    tx.automationApproval.findUniqueOrThrow.mockImplementation(() => {
      order.push('read');
      return Promise.resolve(row());
    });
    vi.mocked(createNotifications).mockImplementation(() => {
      order.push('notify');
      return Promise.resolve(1);
    });
    await service.decide(caller('TL'), 'appr-1', { approve: true });
    expect(order).toEqual(['find', 'write', 'read', 'notify']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('an explicit null note stays null', async () => {
    const { service, tx } = setup();
    await service.decide(caller('TL'), 'appr-1', {
      approve: false,
      note: null,
    });
    expect(
      tx.automationApproval.updateMany.mock.calls[0][0].data.note,
    ).toBeNull();
  });

  it('a lost race gives 409 only after the approval was found in this agency', async () => {
    const { service, tx } = setup();
    tx.automationApproval.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.decide(caller('MANAGER'), 'appr-1', { approve: true }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.automationApproval.findFirst).toHaveBeenCalledTimes(1);
  });

  it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'the list of a %s never carries the agency rule filter, only their own approvals',
    async (role) => {
      const { service, prisma } = setup();
      await service.list(caller(role), query({ status: 'PENDING' }));
      const where = prisma.automationApproval.findMany.mock.calls[0][0].where;
      expect(where).toEqual({ approverId: ME, status: 'PENDING' });
      expect(prisma.automationApproval.count).toHaveBeenCalledWith({ where });
    },
  );
});
