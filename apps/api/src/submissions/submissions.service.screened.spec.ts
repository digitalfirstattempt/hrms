import { BadRequestException } from '@nestjs/common';
import { vi } from 'vitest';
import { submissionScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PrescreeningService } from '../prescreening/prescreening.service.js';
import { assertJoiningSet, assertRejectionReason } from './change-stage.js';
import { NO_JOINING_DATE, NO_REJECTION_REASON } from './submission-messages.js';
import { SubmissionsService } from './submissions.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER' as const };
const dto = { candidateId: 'c1', requirementId: 'r1', answers: [{ questionId: 'q1', answer: 'yes' }] } as never;

describe('assertJoiningSet', () => {
  it('lets every stage but Joined through without reading', async () => {
    const db = { joining: { findUnique: vi.fn() } };
    await assertJoiningSet(db as never, 's1', 'SELECTED');
    expect(db.joining.findUnique).not.toHaveBeenCalled();
  });

  it('refuses a move to Joined with no joining row, and accepts one with it', async () => {
    const db = { joining: { findUnique: vi.fn().mockResolvedValue(null) } };
    await expect(assertJoiningSet(db as never, 's1', 'JOINED')).rejects.toThrow(NO_JOINING_DATE);
    expect(db.joining.findUnique).toHaveBeenCalledWith({ where: { submissionId: 's1' }, select: { id: true } });
    db.joining.findUnique.mockResolvedValue({ id: 'j1' });
    await expect(assertJoiningSet(db as never, 's1', 'JOINED')).resolves.toBeUndefined();
  });
});

describe('assertRejectionReason', () => {
  const db = () => ({ rejectionReason: { findFirst: vi.fn().mockResolvedValue({ id: 'rr1' }) } });

  it('needs no check when no reason is sent', async () => {
    const d = db();
    await assertRejectionReason(d as never, AGENCY, 'DROPPED', null);
    await assertRejectionReason(d as never, AGENCY, 'SELECTED', undefined);
    expect(d.rejectionReason.findFirst).not.toHaveBeenCalled();
  });

  it('accepts an active catalog reason of the agency on a drop', async () => {
    const d = db();
    await expect(assertRejectionReason(d as never, AGENCY, 'DROPPED', 'rr1')).resolves.toBeUndefined();
    expect(d.rejectionReason.findFirst).toHaveBeenCalledWith({
      where: { id: 'rr1', agencyId: AGENCY, archivedAt: null },
      select: { id: true },
    });
  });

  it('refuses a reason that is not in the active catalog, or that goes with a move other than Dropped', async () => {
    const d = db();
    d.rejectionReason.findFirst.mockResolvedValue(null);
    await expect(assertRejectionReason(d as never, AGENCY, 'DROPPED', 'rr9')).rejects.toThrow(NO_REJECTION_REASON);
    const e = db();
    await expect(assertRejectionReason(e as never, AGENCY, 'SELECTED', 'rr1')).rejects.toBeInstanceOf(BadRequestException);
    expect(e.rejectionReason.findFirst).not.toHaveBeenCalled();
  });
});

describe('SubmissionsService screened create, list and prescreen', () => {
  function build() {
    const tx = {};
    const prisma = {
      submission: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function' ? (arg as (t: typeof tx) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    const prescreening = {
      recordAnswers: vi.fn().mockResolvedValue(undefined),
      ofSubmission: vi.fn().mockResolvedValue({ answers: [] }),
    };
    const svc = new SubmissionsService(prisma as unknown as PrismaService, prescreening as unknown as PrescreeningService);
    const create = vi.spyOn(svc, 'create').mockResolvedValue({ id: 's1' } as never);
    return { svc, prisma, prescreening, create, tx };
  }

  it('creates the submission as screened and records the answers in the same transaction', async () => {
    const { svc, prisma, prescreening, create, tx } = build();
    await svc.createScreened(caller, dto, { note: 'Added', hideKnockout: true, requirementChecked: true });
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith(caller, dto, tx, 'Added', true, true);
    expect(prescreening.recordAnswers).toHaveBeenCalledWith(tx, 'r1', 's1', [{ questionId: 'q1', answer: 'yes' }], true);
  });

  it('runs inside the transaction it is given and records no answers when none were sent', async () => {
    const { svc, prisma, prescreening, create } = build();
    const own = {} as never;
    await svc.createScreened(caller, { candidateId: 'c1', requirementId: 'r1' } as never, { db: own });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(caller, expect.anything(), own, null, true, undefined);
    expect(prescreening.recordAnswers).toHaveBeenCalledWith(own, 'r1', 's1', [], undefined);
  });

  it('hands the pre-screening read to the pre-screening service', async () => {
    const { svc, prescreening } = build();
    await svc.prescreen(caller, 's1');
    expect(prescreening.ofSubmission).toHaveBeenCalledWith(caller, 's1');
  });

  it('lists live submissions in scope, narrowed by stage, candidate and search', async () => {
    const { svc, prisma } = build();
    await svc.list(caller, { page: 1, pageSize: 20, stage: 'SELECTED', candidateId: 'c1', q: 'java' } as never);
    const and = (prisma.submission.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }).where.AND;
    expect(and[0]).toEqual(submissionScope(caller));
    expect(and).toContainEqual({ stage: 'SELECTED' });
    expect(and).toContainEqual({ candidateId: 'c1' });
    expect(and).toHaveLength(5);
  });
});
