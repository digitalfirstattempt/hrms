import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RequirementsService } from './requirements.service.js';

vi.mock('./filled-rule.js', async (importActual) => ({
  ...(await importActual<typeof import('./filled-rule.js')>()),
  applyFilledRule: vi.fn().mockResolvedValue(false),
}));
vi.mock('../vendor-visibility/clear-overrides.js', () => ({
  clearOverridesOnPublication: vi.fn().mockResolvedValue(undefined),
}));
import { clearOverridesOnPublication } from '../vendor-visibility/clear-overrides.js';
import { applyFilledRule } from './filled-rule.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', name: 'Boss', role: 'BOSS' as const, reportsToId: null };
const manager = { agencyId: AGENCY, id: 'mgr1', name: 'Meera', role: 'MANAGER' as const, reportsToId: null };

const reqRow = {
  id: 'r1',
  code: 1,
  title: 'Java Dev',
  openings: 2,
  status: 'OPEN',
  priority: 'HIGH',
  filledRule: 'OFF',
  autoReopen: true,
  autoStatusAt: null,
  publishedToVendors: false,
  approvalStatus: 'APPROVED',
  approvalNote: null,
  _count: { submissions: 0 },
  location: null,
  description: null,
  createdAt: new Date('2026-10-09T10:00:00Z'),
  archivedAt: null,
  archivedBy: null,
  client: { id: 'c1', code: 1, name: 'Acme' },
  assignments: [],
};

function build() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'r1', status: 'OPEN', openings: 2, priority: 'HIGH', feePaise: null }]),
    requirement: {
      update: vi.fn().mockResolvedValue({ status: 'OPEN', openings: 2, priority: 'HIGH', feePaise: null }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn(),
    },
    requirementChange: { create: vi.fn().mockResolvedValue({}) },
    requirementVendorPublicationChange: { create: vi.fn().mockResolvedValue({}) },
    requirementApprovalChange: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'sub1' }),
      findMany: vi.fn().mockResolvedValue([
        { id: 'owner1', mutedNotificationKinds: [] },
        { id: 'mgr9', mutedNotificationKinds: [] },
      ]),
    },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    requirement: {
      findFirst: vi.fn().mockResolvedValue({ id: 'r1' }),
      findFirstOrThrow: vi.fn().mockResolvedValue(reqRow),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { svc: new RequirementsService(prisma as unknown as PrismaService), tx, prisma };
}

beforeEach(() => vi.mocked(applyFilledRule).mockClear());

describe('RequirementsService.update runs the filled rule', () => {
  it('runs it after an edit of the openings, the rule or auto-reopen when the status did not change', async () => {
    for (const dto of [{ openings: 3 }, { filledRule: 'CLOSE' }, { autoReopen: false }]) {
      const { svc } = build();
      await svc.update(owner, 'r1', dto as never);
    }
    expect(applyFilledRule).toHaveBeenCalledTimes(3);
    expect(applyFilledRule).toHaveBeenCalledWith(expect.anything(), 'r1', 'owner1', 'EDIT');
  });

  it('does not run it for an edit of the title, nor when the same edit changed the status by hand', async () => {
    const a = build();
    await a.svc.update(owner, 'r1', { title: 'New' } as never);
    const b = build();
    b.tx.requirement.update.mockResolvedValue({ status: 'ON_HOLD', openings: 2, priority: 'HIGH', feePaise: null });
    b.tx.$queryRaw.mockResolvedValue([{ status: 'OPEN', openings: 2, priority: 'HIGH', feePaise: null }]);
    await b.svc.update(owner, 'r1', { status: 'ON_HOLD', openings: 5 } as never);
    expect(applyFilledRule).not.toHaveBeenCalled();
    // the hand-made status change is logged with from and to
    expect(b.tx.requirementChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromStatus: 'OPEN', toStatus: 'ON_HOLD', changedById: 'owner1' }),
    });
  });

  it('forgets the rule-set stamp when a person sets the status or turns the rule off, and keeps it otherwise', async () => {
    const a = build();
    await a.svc.update(owner, 'r1', { status: 'ON_HOLD' } as never);
    expect(a.tx.requirement.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ autoStatusAt: null }) }),
    );
    const b = build();
    await b.svc.update(owner, 'r1', { filledRule: 'OFF' } as never);
    expect(b.tx.requirement.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ autoStatusAt: null }) }),
    );
    const c = build();
    await c.svc.update(owner, 'r1', { title: 'x' } as never);
    expect(c.tx.requirement.update.mock.calls[0]![0]).toEqual(
      expect.objectContaining({ data: { title: 'x' } }),
    );
  });

  it('writes no change row when status, openings, priority and fee are the same', async () => {
    const { svc, tx } = build();
    await svc.update(owner, 'r1', { title: 'x' } as never);
    expect(tx.requirementChange.create).not.toHaveBeenCalled();
  });

  it('answers 404 when the row is gone under the lock', async () => {
    const { svc, tx } = build();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(svc.update(owner, 'r1', { title: 'x' } as never)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('RequirementsService.setVendorPublication', () => {
  it('publishes an approved requirement with the time and a log row', async () => {
    const { svc, tx } = build();
    await svc.setVendorPublication(owner, 'r1', { published: true } as never);
    expect(tx.requirement.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', archivedAt: null, publishedToVendors: false, approvalStatus: 'APPROVED' },
      data: { publishedToVendors: true, publishedAt: expect.any(Date) },
    });
    expect(tx.requirementVendorPublicationChange.create).toHaveBeenCalledWith({
      data: { requirementId: 'r1', published: true, changedById: 'owner1' },
    });
    expect(clearOverridesOnPublication).toHaveBeenCalledWith(tx, 'r1', 'owner1');
  });

  it('withdraws without needing approval and clears the time', async () => {
    const { svc, tx } = build();
    await svc.setVendorPublication(owner, 'r1', { published: false } as never);
    expect(tx.requirement.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', archivedAt: null, publishedToVendors: true },
      data: { publishedToVendors: false, publishedAt: null },
    });
  });

  it('refuses publishing a requirement that is not approved, with its own sentence', async () => {
    const { svc, tx } = build();
    tx.requirement.updateMany.mockResolvedValue({ count: 0 });
    tx.requirement.findFirst.mockResolvedValue({ approvalStatus: 'PENDING' });
    await expect(svc.setVendorPublication(owner, 'r1', { published: true } as never)).rejects.toThrow(
      /approved/i,
    );
  });

  it('says already published, or not published, when the value is the one asked for', async () => {
    const a = build();
    a.tx.requirement.updateMany.mockResolvedValue({ count: 0 });
    a.tx.requirement.findFirst.mockResolvedValue({ approvalStatus: 'APPROVED' });
    await expect(a.svc.setVendorPublication(owner, 'r1', { published: true } as never)).rejects.toThrow(
      'already published',
    );
    const b = build();
    b.tx.requirement.updateMany.mockResolvedValue({ count: 0 });
    b.tx.requirement.findFirst.mockResolvedValue({ approvalStatus: 'APPROVED' });
    await expect(b.svc.setVendorPublication(owner, 'r1', { published: false } as never)).rejects.toThrow(
      'not published',
    );
    const c = build();
    c.tx.requirement.updateMany.mockResolvedValue({ count: 0 });
    c.tx.requirement.findFirst.mockResolvedValue(null);
    await expect(c.svc.setVendorPublication(owner, 'r1', { published: true } as never)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('RequirementsService approval steps', () => {
  const stepRow = (status: string) => ({
    approvalStatus: status,
    title: 'Java Dev',
    client: { name: 'Acme', managerId: 'mgr9' },
  });

  it('submits for approval, logs it and tells the Owners and the client Manager but not the caller', async () => {
    const { svc, tx } = build();
    tx.requirement.findFirst.mockResolvedValue(stepRow('NOT_SUBMITTED'));
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 'r1' }])
      .mockResolvedValueOnce([{ id: 'owner1' }, { id: 'mgr1' }, { id: 'mgr9' }]);
    await svc.submitForApproval(manager, 'r1');
    expect(tx.requirement.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', archivedAt: null, approvalStatus: 'NOT_SUBMITTED' },
      data: { approvalStatus: 'PENDING', approvalNote: null },
    });
    expect(tx.requirementApprovalChange.create).toHaveBeenCalledWith({
      data: { requirementId: 'r1', fromStatus: 'NOT_SUBMITTED', toStatus: 'PENDING', note: null, changedById: 'mgr1' },
    });
    const sent = (tx.notification.createMany.mock.calls[0]![0] as { data: { userId: string; message: string }[] }).data;
    expect(sent.map((s) => s.userId)).toEqual(['owner1', 'mgr9']);
    expect(sent[0]?.message).toBe('Meera asked you to approve Java Dev (Acme).');
  });

  it('refuses to submit a requirement that is already pending or approved', async () => {
    const { svc, tx } = build();
    tx.requirement.findFirst.mockResolvedValue(stepRow('APPROVED'));
    await expect(svc.submitForApproval(manager, 'r1')).rejects.toThrow(/not submitted or was rejected/);
  });

  it('answers 404 when the requirement is gone or archived under the lock, and 409 when the status moved', async () => {
    const gone = build();
    gone.tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(gone.svc.submitForApproval(manager, 'r1')).rejects.toBeInstanceOf(NotFoundException);
    const none = build();
    none.tx.$queryRaw.mockResolvedValueOnce([{ id: 'r1' }]);
    none.tx.requirement.findFirst.mockResolvedValue(null);
    await expect(none.svc.submitForApproval(manager, 'r1')).rejects.toBeInstanceOf(NotFoundException);
    const raced = build();
    raced.tx.requirement.findFirst.mockResolvedValue(stepRow('NOT_SUBMITTED'));
    raced.tx.requirement.updateMany.mockResolvedValue({ count: 0 });
    await expect(raced.svc.submitForApproval(manager, 'r1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a Manager deciding what they submitted themselves, but lets the Owner', async () => {
    const own = build();
    own.tx.requirementApprovalChange.findFirst.mockResolvedValue({ changedById: 'mgr1' });
    own.tx.requirement.findFirst.mockResolvedValue(stepRow('PENDING'));
    await expect(own.svc.approve(manager, 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    const boss = build();
    boss.tx.requirementApprovalChange.findFirst.mockResolvedValue({ changedById: 'owner1' });
    boss.tx.requirement.findFirst.mockResolvedValue(stepRow('PENDING'));
    await expect(boss.svc.approve(owner, 'r1')).resolves.toBeDefined();
    // the Owner decided their own submission: nobody to tell
    expect(boss.tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('refuses a requirement that is not waiting for approval', async () => {
    const { svc, tx } = build();
    tx.requirement.findFirst.mockResolvedValue(stepRow('NOT_SUBMITTED'));
    await expect(svc.approve(owner, 'r1')).rejects.toThrow('not waiting for approval');
  });

  it('tells the submitter the outcome, with the reason on a rejection', async () => {
    const approved = build();
    approved.tx.requirementApprovalChange.findFirst.mockResolvedValue({ changedById: 'sub1' });
    approved.tx.requirement.findFirst.mockResolvedValue(stepRow('PENDING'));
    approved.tx.user.findMany.mockResolvedValue([{ id: 'sub1', mutedNotificationKinds: [] }]);
    await approved.svc.approve(owner, 'r1');
    expect(approved.tx.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ userId: 'sub1', message: 'Boss approved Java Dev (Acme).' })],
      }),
    );
    const rejected = build();
    rejected.tx.requirementApprovalChange.findFirst.mockResolvedValue({ changedById: 'sub1' });
    rejected.tx.requirement.findFirst.mockResolvedValue(stepRow('PENDING'));
    rejected.tx.user.findMany.mockResolvedValue([{ id: 'sub1', mutedNotificationKinds: [] }]);
    await rejected.svc.reject(owner, 'r1', { reason: 'Fee too low' });
    expect(rejected.tx.requirement.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', archivedAt: null, approvalStatus: 'PENDING' },
      data: { approvalStatus: 'REJECTED', approvalNote: 'Fee too low' },
    });
    expect(rejected.tx.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ message: 'Boss rejected Java Dev (Acme): Fee too low' })],
      }),
    );
  });

  it('tells nobody when the submitter has since been archived', async () => {
    const { svc, tx } = build();
    tx.requirementApprovalChange.findFirst.mockResolvedValue({ changedById: 'sub1' });
    tx.requirement.findFirst.mockResolvedValue(stepRow('PENDING'));
    tx.user.findFirst.mockResolvedValue(null);
    await svc.approve(owner, 'r1');
    expect(tx.notification.createMany).not.toHaveBeenCalled();
  });
});
