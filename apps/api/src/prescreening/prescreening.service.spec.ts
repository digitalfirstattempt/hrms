import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MAX_PRESCREEN_QUESTIONS, canSeePrescreenCriteria } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  CANNOT_PUT_FORWARD,
  NO_QUESTION,
  NO_REQUIREMENT,
  PrescreeningService,
  REQUIRES_SCREENING,
} from './prescreening.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const mgr = { id: 'mgr', role: 'MANAGER' as const, agencyId: AGENCY };
const recruiter = { id: 'rec', role: 'RECRUITER' as const, agencyId: AGENCY };
const PAGE = { page: 2, pageSize: 10 } as never;

const q = (over: Record<string, unknown> = {}) => ({
  id: 'q1', text: 'Own a bike?', type: 'YES_NO', mandatory: false, knockout: false, expectedYes: null, minNumber: null, score: 0, ...over,
});

function setup() {
  const tx = {
    $queryRaw: vi.fn(),
    prescreenQuestion: { count: vi.fn().mockResolvedValue(0), create: vi.fn().mockResolvedValue(q()), findMany: vi.fn().mockResolvedValue([]) },
    prescreenAnswer: { createMany: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]),
    ),
    requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'r1' }) },
    prescreenQuestion: { findMany: vi.fn().mockResolvedValue([q()]), count: vi.fn().mockResolvedValue(1), findFirst: vi.fn().mockResolvedValue(q()), update: vi.fn().mockResolvedValue(q()) },
    submission: { findFirst: vi.fn().mockResolvedValue({ id: 's1' }) },
    prescreenAnswer: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return { service: new PrescreeningService(db as unknown as PrismaService), db, tx };
}

describe('list', () => {
  it('is 404 outside the requirement scope and reads archived requirements too', async () => {
    const { service, db } = setup();
    db.requirement.findFirst.mockResolvedValue(null);
    await expect(service.list(recruiter, 'r1', PAGE)).rejects.toThrow(NO_REQUIREMENT);
    db.requirement.findFirst.mockResolvedValue({ id: 'r1' });
    await service.list(mgr, 'r1', PAGE);
    expect(db.requirement.findFirst.mock.calls[1][0].where.AND[2]).toEqual({});
  });

  it('shows the answer key (knockout, expected answer, minimum, score) only to roles that may see it', async () => {
    const { service, db } = setup();
    await service.list(mgr, 'r1', PAGE);
    await service.list(recruiter, 'r1', PAGE);
    const sel = (i: number) => db.prescreenQuestion.findMany.mock.calls[i][0].select;
    expect(canSeePrescreenCriteria('MANAGER')).toBe(true);
    expect(sel(0)).toMatchObject({ knockout: true, expectedYes: true, minNumber: true, score: true });
    expect(canSeePrescreenCriteria('RECRUITER')).toBe(false);
    expect(sel(1)).toMatchObject({ knockout: false, expectedYes: false, minNumber: false, score: false });
    expect(db.prescreenQuestion.findMany.mock.calls[0][0].where).toEqual({ requirementId: 'r1', archivedAt: null });
  });
});

describe('create', () => {
  const dto = { text: 'Own a bike?', type: 'YES_NO' } as never;

  it('refuses an archived or out-of-scope requirement', async () => {
    const { service, db } = setup();
    db.requirement.findFirst.mockResolvedValue(null);
    await expect(service.create(mgr, 'r1', dto)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.requirement.findFirst.mock.calls[0][0].where.AND[2]).toEqual({ archivedAt: null });
  });

  it.each([
    ['an expected answer on a number question', { type: 'NUMBER', expectedYes: true }],
    ['a minimum on a yes/no question', { type: 'YES_NO', minNumber: 3 }],
    ['a score with no criterion to earn it', { type: 'YES_NO', score: 5 }],
    ['a knockout that is not mandatory', { type: 'YES_NO', expectedYes: true, knockout: true }],
  ])('refuses %s before anything is locked', async (_n, extra) => {
    const { service, db } = setup();
    await expect(service.create(mgr, 'r1', { text: 'x', ...extra } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('locks the requirement, caps the live questions and writes the question with its defaults', async () => {
    const { service, tx } = setup();
    await service.create(mgr, 'r1', dto);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.prescreenQuestion.create.mock.calls[0][0].data).toEqual({
      text: 'Own a bike?', type: 'YES_NO', mandatory: false, knockout: false, expectedYes: null, minNumber: null, score: 0, requirementId: 'r1',
    });
    tx.prescreenQuestion.count.mockResolvedValue(MAX_PRESCREEN_QUESTIONS);
    await expect(service.create(mgr, 'r1', dto)).rejects.toThrow(`at most ${MAX_PRESCREEN_QUESTIONS}`);
  });
});

describe('update and archive', () => {
  it('is 404 for a question that is archived or belongs to another requirement', async () => {
    const { service, db } = setup();
    db.prescreenQuestion.findFirst.mockResolvedValue(null);
    await expect(service.update(mgr, 'r1', 'q9', {} as never)).rejects.toThrow(NO_QUESTION);
    await expect(service.archive(mgr, 'r1', 'q9')).rejects.toBeInstanceOf(NotFoundException);
    expect(db.prescreenQuestion.findFirst.mock.calls[0][0].where).toEqual({ id: 'q9', requirementId: 'r1', archivedAt: null });
  });

  it('keeps what the body leaves out, never changes the type, and lets a null clear the criterion', async () => {
    const { service, db } = setup();
    db.prescreenQuestion.findFirst.mockResolvedValue(q({ expectedYes: true, mandatory: true, score: 5 }));
    await service.update(mgr, 'r1', 'q1', { text: 'New?' } as never);
    expect(db.prescreenQuestion.update.mock.calls[0][0].data).toEqual({ text: 'New?', mandatory: true, knockout: false, expectedYes: true, minNumber: null, score: 5 });
    await service.update(mgr, 'r1', 'q1', { expectedYes: null, score: 0 } as never);
    expect(db.prescreenQuestion.update.mock.calls[1][0].data).toMatchObject({ expectedYes: null, score: 0 });
    await service.update(mgr, 'r1', 'q1', { mandatory: false, knockout: false, minNumber: undefined } as never);
    expect(db.prescreenQuestion.update.mock.calls[2][0].data).toMatchObject({ mandatory: false, minNumber: null });
  });

  it('refuses an edit that leaves the question inconsistent', async () => {
    const { service, db } = setup();
    db.prescreenQuestion.findFirst.mockResolvedValue(q({ type: 'NUMBER', minNumber: 3 }));
    await expect(service.update(mgr, 'r1', 'q1', { minNumber: null, score: 4 } as never)).rejects.toThrow('Set the expected answer or the minimum');
    expect(db.prescreenQuestion.update).not.toHaveBeenCalled();
  });

  it('archives by stamping the time and never deleting', async () => {
    const { service, db } = setup();
    await service.archive(mgr, 'r1', 'q1');
    expect(db.prescreenQuestion.update.mock.calls[0][0].data.archivedAt).toBeInstanceOf(Date);
  });
});

describe('assertNoRequiredQuestions', () => {
  it('refuses a submit path that cannot ask the questions when a mandatory one is live', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.count.mockResolvedValue(1);
    await expect(service.assertNoRequiredQuestions(tx as never, 'r1')).rejects.toThrow(REQUIRES_SCREENING);
    expect(tx.prescreenQuestion.count.mock.calls[0][0].where).toEqual({ requirementId: 'r1', archivedAt: null, mandatory: true });
    tx.prescreenQuestion.count.mockResolvedValue(0);
    await expect(service.assertNoRequiredQuestions(tx as never, 'r1')).resolves.toBeUndefined();
  });
});

describe('recordAnswers', () => {
  const run = (service: PrescreeningService, tx: ReturnType<typeof setup>['tx'], answers: unknown[], hide = false) =>
    service.recordAnswers(tx as never, 'r1', 's1', answers as never, hide);

  it('saves nothing for a requirement with no questions', async () => {
    const { service, tx } = setup();
    await run(service, tx, []);
    expect(tx.prescreenAnswer.createMany).not.toHaveBeenCalled();
  });

  it('refuses an answer to an unknown question and a question answered twice', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.findMany.mockResolvedValue([q()]);
    await expect(run(service, tx, [{ questionId: 'other', answer: 'YES' }])).rejects.toThrow('changed');
    await expect(run(service, tx, [{ questionId: 'q1', answer: 'YES' }, { questionId: 'q1', answer: 'NO' }])).rejects.toThrow('Answer each question once.');
  });

  it('refuses an answer that does not fit the type, naming the question', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.findMany.mockResolvedValue([q({ type: 'NUMBER' })]);
    await expect(run(service, tx, [{ questionId: 'q1', answer: 'lots' }])).rejects.toThrow('Answer “Own a bike?” as number');
  });

  it('refuses a mandatory question left blank, listing every one missing', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.findMany.mockResolvedValue([q({ mandatory: true }), q({ id: 'q2', text: 'City?', type: 'TEXT', mandatory: true })]);
    await expect(run(service, tx, [])).rejects.toThrow('“Own a bike?”, “City?”');
  });

  it('refuses a knockout that is not met, and tells a vendor nothing about which question it was', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.findMany.mockResolvedValue([q({ mandatory: true, knockout: true, expectedYes: true })]);
    await expect(run(service, tx, [{ questionId: 'q1', answer: 'no' }])).rejects.toThrow('must-have: “Own a bike?”');
    const error = await run(service, tx, [{ questionId: 'q1', answer: 'no' }], true).catch((e: unknown) => e);
    expect((error as Error).message).toBe(CANNOT_PUT_FORWARD);
    expect((error as Error).message).not.toContain('bike');
    expect(tx.prescreenAnswer.createMany).not.toHaveBeenCalled();
  });

  it('saves one row per live question with the normalised answer, whether it met the criterion and the score earned, blank for a skipped optional question', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.findMany.mockResolvedValue([
      q({ expectedYes: true, score: 4 }),
      q({ id: 'q2', text: 'CTC?', type: 'NUMBER', minNumber: 10, score: 6 }),
      q({ id: 'q3', text: 'Notes', type: 'TEXT' }),
    ]);
    await run(service, tx, [{ questionId: 'q1', answer: ' yes ' }, { questionId: 'q2', answer: '5' }]);
    expect(tx.prescreenAnswer.createMany.mock.calls[0][0].data).toEqual([
      { submissionId: 's1', questionId: 'q1', questionText: 'Own a bike?', answer: 'YES', met: true, maxScore: 4, scoreAwarded: 4 },
      { submissionId: 's1', questionId: 'q2', questionText: 'CTC?', answer: '5', met: false, maxScore: 6, scoreAwarded: 0 },
      { submissionId: 's1', questionId: 'q3', questionText: 'Notes', answer: '', met: null, maxScore: 0, scoreAwarded: 0 },
    ]);
  });
});

describe('ofSubmission', () => {
  const rows = [
    { questionId: 'q1', questionText: 'Own a bike?', answer: 'YES', met: true, maxScore: 4, scoreAwarded: 4 },
    { questionId: 'q2', questionText: 'CTC?', answer: '5', met: false, maxScore: 6, scoreAwarded: 0 },
  ];

  it('is 404 for a submission outside the caller scope', async () => {
    const { service, db } = setup();
    db.submission.findFirst.mockResolvedValue(null);
    await expect(service.ofSubmission(mgr, 's1')).rejects.toThrow('not found in the pipeline');
  });

  it('shows the scoring and totals to roles that see the key', async () => {
    const { service, db } = setup();
    db.prescreenAnswer.findMany.mockResolvedValue(rows);
    const out = await service.ofSubmission(mgr, 's1');
    expect(out).toMatchObject({ score: 4, maxScore: 10 });
    expect(out.answers[0]).toMatchObject({ question: 'Own a bike?', met: true, scoreAwarded: 4 });
  });

  it('shows everyone else only the question and the answer, never whether it met or its score', async () => {
    const { service, db } = setup();
    db.prescreenAnswer.findMany.mockResolvedValue(rows);
    const out = await service.ofSubmission(recruiter, 's1');
    expect(out).toEqual({ answers: [{ questionId: 'q1', question: 'Own a bike?', answer: 'YES' }, { questionId: 'q2', question: 'CTC?', answer: '5' }] });
  });
});
