import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MAX_PRESCREEN_QUESTIONS, type Role } from '@fa/shared';
import { requirementScope, submissionScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import {
  CANNOT_PUT_FORWARD,
  NO_QUESTION,
  NO_REQUIREMENT,
  PrescreeningService,
  REQUIRES_SCREENING,
} from './prescreening.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const REQ = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const QUESTION = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const SUBMISSION = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const caller = (role: Role) => ({ id: ME, role, agencyId: AGENCY });

const KEY_COLUMNS = ['knockout', 'expectedYes', 'minNumber', 'score'];

function question(over: Record<string, unknown> = {}) {
  return {
    id: QUESTION,
    requirementId: REQ,
    text: 'Own a laptop?',
    type: 'YES_NO',
    mandatory: false,
    knockout: false,
    expectedYes: null,
    minNumber: null,
    score: 0,
    archivedAt: null,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    ...over,
  };
}

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    prescreenQuestion: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(async (args: { data: object }) => ({
        id: QUESTION,
        ...args.data,
      })),
      findMany: vi.fn().mockResolvedValue([]),
    },
    prescreenAnswer: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
  };
  const prisma = {
    requirement: { findFirst: vi.fn().mockResolvedValue({ id: REQ }) },
    submission: { findFirst: vi.fn().mockResolvedValue({ id: SUBMISSION }) },
    prescreenQuestion: {
      findMany: vi.fn().mockReturnValue('findMany'),
      count: vi.fn().mockReturnValue('count'),
      findFirst: vi.fn().mockResolvedValue(question()),
      update: vi.fn(
        async (args: { where: object; data: Record<string, unknown> }) => ({
          id: QUESTION,
          ...args.data,
        }),
      ),
    },
    prescreenAnswer: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === 'function' ? arg(tx) : arg,
  );
  const service = new PrescreeningService(prisma as unknown as PrismaService);
  return { service, prisma, tx };
}

const asTx = (tx: unknown) => tx as Prisma.TransactionClient;

describe('PrescreeningService.list', () => {
  it('is a 404 outside the requirement scope, and lists nothing', async () => {
    const { service, prisma } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    const error = await service
      .list(caller('RECRUITER'), REQ, { page: 1, pageSize: 25 })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(NO_REQUIREMENT);
    expect(prisma.prescreenQuestion.findMany).not.toHaveBeenCalled();
  });

  it('reads the requirement through its scope and lets an archived one list', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([[], 0]);
    await service.list(caller('MANAGER'), REQ, { page: 1, pageSize: 25 });
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: REQ }, requirementScope(caller('MANAGER')), {}] },
      select: { id: true },
    });
  });

  it('lists only live questions, oldest first, paged', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([[{ id: QUESTION }], 31]);
    const out = await service.list(caller('BOSS'), REQ, {
      page: 2,
      pageSize: 30,
    });
    const args = prisma.prescreenQuestion.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({ requirementId: REQ, archivedAt: null });
    expect(args.orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
    expect(args).toMatchObject({ skip: 30, take: 30 });
    expect(prisma.prescreenQuestion.count).toHaveBeenCalledWith({
      where: args.where,
    });
    expect(out).toEqual({
      items: [{ id: QUESTION }],
      total: 31,
      page: 2,
      pageSize: 30,
    });
  });

  it('returns no items past the end with the total', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([[], 3]);
    await expect(
      service.list(caller('BOSS'), REQ, { page: 9, pageSize: 25 }),
    ).resolves.toEqual({ items: [], total: 3, page: 9, pageSize: 25 });
  });

  it('hides the answer key from a Recruiter', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([[], 0]);
    await service.list(caller('RECRUITER'), REQ, { page: 1, pageSize: 25 });
    const select = prisma.prescreenQuestion.findMany.mock.calls[0]?.[0].select;
    expect(select).toMatchObject({
      id: true,
      text: true,
      type: true,
      mandatory: true,
    });
    for (const key of KEY_COLUMNS) expect(select[key]).toBe(false);
  });

  it('shows the answer key to the Owner', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([[], 0]);
    await service.list(caller('BOSS'), REQ, { page: 1, pageSize: 25 });
    const select = prisma.prescreenQuestion.findMany.mock.calls[0]?.[0].select;
    for (const key of KEY_COLUMNS) expect(select[key]).toBe(true);
  });
});

describe('PrescreeningService.create', () => {
  it('is a 404 for an archived or out-of-scope requirement, writing nothing', async () => {
    const { service, prisma } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(
      service.create(caller('BOSS'), REQ, { text: 'Q', type: 'TEXT' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: REQ },
          requirementScope(caller('BOSS')),
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses an invalid question before taking the lock', async () => {
    const { service, prisma } = setup();
    const error = await service
      .create(caller('BOSS'), REQ, {
        text: 'Q',
        type: 'TEXT',
        knockout: true,
        mandatory: true,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'A knockout question needs the expected answer or the minimum.',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('applies the defaults for what is left out', async () => {
    const { service, tx } = setup();
    await service.create(caller('BOSS'), REQ, {
      text: 'Own a laptop?',
      type: 'YES_NO',
    });
    expect(tx.prescreenQuestion.create).toHaveBeenCalledWith({
      data: {
        text: 'Own a laptop?',
        type: 'YES_NO',
        mandatory: false,
        knockout: false,
        expectedYes: null,
        minNumber: null,
        score: 0,
        requirementId: REQ,
      },
      select: expect.objectContaining({ id: true, score: true }),
    });
  });

  it('keeps what the Owner sets', async () => {
    const { service, tx } = setup();
    await service.create(caller('BOSS'), REQ, {
      text: 'Years of experience',
      type: 'NUMBER',
      mandatory: true,
      knockout: true,
      minNumber: 2,
      score: 5,
    });
    expect(tx.prescreenQuestion.create.mock.calls[0]?.[0].data).toMatchObject({
      mandatory: true,
      knockout: true,
      minNumber: 2,
      expectedYes: null,
      score: 5,
    });
  });

  it('locks the requirement before it counts the live questions', async () => {
    const { service, tx } = setup();
    await service.create(caller('BOSS'), REQ, { text: 'Q', type: 'TEXT' });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.prescreenQuestion.count.mock.invocationCallOrder[0] ?? 0,
    );
    expect(tx.prescreenQuestion.count).toHaveBeenCalledWith({
      where: { requirementId: REQ, archivedAt: null },
    });
  });

  it('refuses the question after the cap and takes the last one', async () => {
    const full = setup();
    full.tx.prescreenQuestion.count.mockResolvedValue(MAX_PRESCREEN_QUESTIONS);
    const error = await full.service
      .create(caller('BOSS'), REQ, { text: 'Q', type: 'TEXT' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      `A requirement can have at most ${MAX_PRESCREEN_QUESTIONS} pre-screening questions.`,
    );
    expect(full.tx.prescreenQuestion.create).not.toHaveBeenCalled();

    const last = setup();
    last.tx.prescreenQuestion.count.mockResolvedValue(
      MAX_PRESCREEN_QUESTIONS - 1,
    );
    await last.service.create(caller('BOSS'), REQ, { text: 'Q', type: 'TEXT' });
    expect(last.tx.prescreenQuestion.create).toHaveBeenCalledTimes(1);
  });
});

describe('PrescreeningService.update', () => {
  const current = question({
    text: 'Years of experience',
    type: 'NUMBER',
    mandatory: true,
    knockout: true,
    minNumber: 2,
    score: 3,
  });

  it('keeps every field the request leaves out', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(current);
    await service.update(caller('BOSS'), REQ, QUESTION, {});
    expect(prisma.prescreenQuestion.update.mock.calls[0]?.[0].data).toEqual({
      text: 'Years of experience',
      mandatory: true,
      knockout: true,
      expectedYes: null,
      minNumber: 2,
      score: 3,
    });
  });

  it('clears a criterion on an explicit null and changes what is sent', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(
      question({ expectedYes: true, score: 2, mandatory: true }),
    );
    await service.update(caller('BOSS'), REQ, QUESTION, {
      expectedYes: null,
      score: 0,
      text: 'New text',
    });
    expect(
      prisma.prescreenQuestion.update.mock.calls[0]?.[0].data,
    ).toMatchObject({
      expectedYes: null,
      score: 0,
      text: 'New text',
      mandatory: true,
    });
  });

  it('keeps a number minimum of zero rather than falling back to the old one', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(current);
    await service.update(caller('BOSS'), REQ, QUESTION, { minNumber: 0 });
    expect(
      prisma.prescreenQuestion.update.mock.calls[0]?.[0].data.minNumber,
    ).toBe(0);
  });

  it('never writes the type, and checks the merged question against the stored type', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(current);
    await service.update(caller('BOSS'), REQ, QUESTION, {});
    expect(
      prisma.prescreenQuestion.update.mock.calls[0]?.[0].data,
    ).not.toHaveProperty('type');
    // A yes or no expectation on a number question is refused with the stored type.
    const error = await service
      .update(caller('BOSS'), REQ, QUESTION, { expectedYes: true })
      .catch((e: unknown) => e);
    expect((error as BadRequestException).message).toBe(
      'Only a yes or no question has an expected answer.',
    );
  });

  it('only updates a question that is still live (an archive in between is a 404)', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(current);
    await service.update(caller('BOSS'), REQ, QUESTION, { score: 4 });
    expect(prisma.prescreenQuestion.update.mock.calls[0]?.[0].where).toEqual({
      id: QUESTION,
      archivedAt: null,
    });
  });

  it('is a 404 for a question that is not live on this requirement', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(null);
    const error = await service
      .update(caller('BOSS'), REQ, QUESTION, { text: 'x' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(NO_QUESTION);
    expect(prisma.prescreenQuestion.findFirst).toHaveBeenCalledWith({
      where: { id: QUESTION, requirementId: REQ, archivedAt: null },
    });
    expect(prisma.prescreenQuestion.update).not.toHaveBeenCalled();
  });

  it('is a 404 for an out-of-scope or archived requirement, before the question lookup', async () => {
    const { service, prisma } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(
      service.update(caller('BOSS'), REQ, QUESTION, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.prescreenQuestion.findFirst).not.toHaveBeenCalled();
  });

  it('refuses an invalid merged question and writes nothing', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(current);
    await expect(
      service.update(caller('BOSS'), REQ, QUESTION, { mandatory: false }),
    ).rejects.toThrow('A knockout question must be mandatory.');
    expect(prisma.prescreenQuestion.update).not.toHaveBeenCalled();
  });
});

describe('PrescreeningService.archive', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T19:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sets archivedAt and returns the question with the role’s columns', async () => {
    const { service, prisma } = setup();
    await service.archive(caller('RECRUITER'), REQ, QUESTION);
    expect(prisma.prescreenQuestion.update).toHaveBeenCalledWith({
      where: { id: QUESTION, archivedAt: null },
      data: { archivedAt: new Date('2026-11-28T19:00:00.000Z') },
      select: expect.objectContaining({ knockout: false, score: false }),
    });
  });

  it('is a 404 for a question already archived', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(null);
    await expect(
      service.archive(caller('BOSS'), REQ, QUESTION),
    ).rejects.toThrow(NO_QUESTION);
    expect(prisma.prescreenQuestion.update).not.toHaveBeenCalled();
  });

  it('is a 404 for an archived requirement', async () => {
    const { service, prisma } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(
      service.archive(caller('BOSS'), REQ, QUESTION),
    ).rejects.toThrow(NO_REQUIREMENT);
  });
});

describe('PrescreeningService.assertNoRequiredQuestions', () => {
  it('passes when no live mandatory question exists, after taking the lock', async () => {
    const { service, tx } = setup();
    await expect(
      service.assertNoRequiredQuestions(asTx(tx), REQ),
    ).resolves.toBeUndefined();
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.prescreenQuestion.count).toHaveBeenCalledWith({
      where: { requirementId: REQ, archivedAt: null, mandatory: true },
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.prescreenQuestion.count.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('refuses when a live mandatory question exists (400)', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.count.mockResolvedValue(2);
    const error = await service
      .assertNoRequiredQuestions(asTx(tx), REQ)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(REQUIRES_SCREENING);
  });
});

describe('PrescreeningService.lockRequirement', () => {
  it('locks that one requirement row FOR NO KEY UPDATE, which foreign key checks do not wait for (T-2565)', async () => {
    const { service, tx } = setup();
    await service.lockRequirement(asTx(tx), REQ);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, id] = tx.$queryRaw.mock.calls[0] as [string[], string];
    expect(strings.join('?')).toBe(
      'SELECT "id" FROM "requirements" WHERE "id" = ? FOR NO KEY UPDATE',
    );
    expect(id).toBe(REQ);
  });
});

describe('PrescreeningService.recordAnswers', () => {
  const yesNo = question({
    id: 'q-yes',
    text: 'Own a laptop?',
    type: 'YES_NO',
    mandatory: true,
    expectedYes: true,
    score: 2,
  });
  const number = question({
    id: 'q-num',
    text: 'Years of experience',
    type: 'NUMBER',
    minNumber: 3,
    score: 3,
  });
  const text = question({ id: 'q-text', text: 'Notes', type: 'TEXT' });

  function run(
    questions: object[],
    answers: { questionId: string; answer: string }[],
    hide = false,
  ) {
    const { service, tx } = setup();
    tx.prescreenQuestion.findMany.mockResolvedValue(questions);
    return {
      tx,
      promise: service.recordAnswers(asTx(tx), REQ, SUBMISSION, answers, hide),
    };
  }

  it('reads the live questions in order and takes no lock: the caller took it before the insert (T-2565)', async () => {
    const { tx, promise } = run([], []);
    await promise;
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.prescreenQuestion.findMany).toHaveBeenCalledWith({
      where: { requirementId: REQ, archivedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  });

  it('saves nothing for a requirement with no questions', async () => {
    const { tx, promise } = run([], []);
    await promise;
    expect(tx.prescreenAnswer.createMany).not.toHaveBeenCalled();
  });

  it('refuses an answer to an unknown or archived question', async () => {
    const { tx, promise } = run(
      [yesNo],
      [{ questionId: 'gone', answer: 'YES' }],
    );
    await expect(promise).rejects.toThrow(
      'The questions for this requirement changed. Reload them and answer again.',
    );
    expect(tx.prescreenAnswer.createMany).not.toHaveBeenCalled();
  });

  it('refuses a question answered twice', async () => {
    const { tx, promise } = run(
      [yesNo],
      [
        { questionId: 'q-yes', answer: 'YES' },
        { questionId: 'q-yes', answer: 'NO' },
      ],
    );
    await expect(promise).rejects.toThrow('Answer each question once.');
    expect(tx.prescreenAnswer.createMany).not.toHaveBeenCalled();
  });

  it('scores a met criterion and gives nothing for a missed one', async () => {
    const { tx, promise } = run(
      [yesNo, number],
      [
        { questionId: 'q-yes', answer: 'yes' },
        { questionId: 'q-num', answer: '2' },
      ],
    );
    await promise;
    expect(tx.prescreenAnswer.createMany).toHaveBeenCalledWith({
      data: [
        {
          submissionId: SUBMISSION,
          questionId: 'q-yes',
          questionText: 'Own a laptop?',
          answer: 'YES',
          met: true,
          maxScore: 2,
          scoreAwarded: 2,
        },
        {
          submissionId: SUBMISSION,
          questionId: 'q-num',
          questionText: 'Years of experience',
          answer: '2',
          met: false,
          maxScore: 3,
          scoreAwarded: 0,
        },
      ],
    });
  });

  it('meets a number criterion exactly at the minimum', async () => {
    const { tx, promise } = run(
      [yesNo, number],
      [
        { questionId: 'q-yes', answer: 'YES' },
        { questionId: 'q-num', answer: '3' },
      ],
    );
    await promise;
    expect(
      tx.prescreenAnswer.createMany.mock.calls[0]?.[0].data[1],
    ).toMatchObject({ met: true, scoreAwarded: 3 });
  });

  it('saves a blank row for a skipped optional question, with no criterion met', async () => {
    const { tx, promise } = run(
      [yesNo, text],
      [{ questionId: 'q-yes', answer: 'YES' }],
    );
    await promise;
    expect(tx.prescreenAnswer.createMany.mock.calls[0]?.[0].data[1]).toEqual({
      submissionId: SUBMISSION,
      questionId: 'q-text',
      questionText: 'Notes',
      answer: '',
      met: null,
      maxScore: 0,
      scoreAwarded: 0,
    });
  });

  it('lists every blank mandatory question', async () => {
    const second = question({
      id: 'q-2',
      text: 'Can relocate?',
      mandatory: true,
    });
    const { tx, promise } = run([yesNo, second, text], []);
    await expect(promise).rejects.toThrow(
      'Answer the required questions first: “Own a laptop?”, “Can relocate?”.',
    );
    expect(tx.prescreenAnswer.createMany).not.toHaveBeenCalled();
  });

  it('treats a whitespace-only answer as blank', async () => {
    const { promise } = run([yesNo], [{ questionId: 'q-yes', answer: '   ' }]);
    await expect(promise).rejects.toThrow(
      'Answer the required questions first: “Own a laptop?”.',
    );
  });

  it('refuses an answer that does not fit its type, naming the type', async () => {
    const { tx, promise } = run(
      [yesNo, number],
      [
        { questionId: 'q-yes', answer: 'maybe' },
        { questionId: 'q-num', answer: '2' },
      ],
    );
    await expect(promise).rejects.toThrow(
      'Answer “Own a laptop?” as yes or no.',
    );
    expect(tx.prescreenAnswer.createMany).not.toHaveBeenCalled();
  });

  it('refuses a number that is not a plain decimal', async () => {
    const { promise } = run([number], [{ questionId: 'q-num', answer: '1e3' }]);
    await expect(promise).rejects.toThrow(
      'Answer “Years of experience” as number.',
    );
  });

  const knockout = question({
    id: 'q-ko',
    text: 'Willing to join in 15 days?',
    mandatory: true,
    knockout: true,
    expectedYes: true,
  });

  it('refuses an unmet knockout naming the question', async () => {
    const { tx, promise } = run(
      [knockout],
      [{ questionId: 'q-ko', answer: 'NO' }],
    );
    await expect(promise).rejects.toThrow(
      'This candidate does not meet a must-have: “Willing to join in 15 days?”. They cannot be put forward for this requirement.',
    );
    expect(tx.prescreenAnswer.createMany).not.toHaveBeenCalled();
  });

  it('hides the knockout question from a vendor', async () => {
    const { promise } = run(
      [knockout],
      [{ questionId: 'q-ko', answer: 'NO' }],
      true,
    );
    const error = await promise.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(CANNOT_PUT_FORWARD);
    expect((error as BadRequestException).message).not.toContain('15 days');
  });

  it('lets a met knockout through', async () => {
    const { tx, promise } = run(
      [knockout],
      [{ questionId: 'q-ko', answer: 'YES' }],
      true,
    );
    await promise;
    expect(tx.prescreenAnswer.createMany).toHaveBeenCalledTimes(1);
  });

  it('reports a missing mandatory answer before an unmet knockout', async () => {
    const { promise } = run(
      [yesNo, knockout],
      [{ questionId: 'q-ko', answer: 'NO' }],
    );
    await expect(promise).rejects.toThrow(
      'Answer the required questions first: “Own a laptop?”.',
    );
  });
});

describe('PrescreeningService.ofSubmission', () => {
  const rows = [
    {
      questionId: 'q1',
      questionText: 'Own a laptop?',
      answer: 'YES',
      met: true,
      maxScore: 2,
      scoreAwarded: 2,
    },
    {
      questionId: 'q2',
      questionText: 'Years',
      answer: '1',
      met: false,
      maxScore: 3,
      scoreAwarded: 0,
    },
    {
      questionId: 'q3',
      questionText: 'Notice',
      answer: '30',
      met: true,
      maxScore: 3,
      scoreAwarded: 3,
    },
  ];

  it('is a 404 outside the submission scope and reads no answers', async () => {
    const { service, prisma } = setup();
    prisma.submission.findFirst.mockResolvedValue(null);
    const error = await service
      .ofSubmission(caller('RECRUITER'), SUBMISSION)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(NO_SUBMISSION);
    expect(prisma.submission.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: SUBMISSION }, submissionScope(caller('RECRUITER'))],
      },
      select: { id: true },
    });
    expect(prisma.prescreenAnswer.findMany).not.toHaveBeenCalled();
  });

  it('reads the answers in question order, bounded', async () => {
    const { service, prisma } = setup();
    await service.ofSubmission(caller('BOSS'), SUBMISSION);
    const args = prisma.prescreenAnswer.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({ submissionId: SUBMISSION });
    expect(args.orderBy).toEqual([
      { question: { createdAt: 'asc' } },
      { questionId: 'asc' },
    ]);
    expect(args.take).toBe(MAX_PRESCREEN_QUESTIONS);
  });

  it('gives a Recruiter the answers only, with no score', async () => {
    const { service, prisma } = setup();
    prisma.prescreenAnswer.findMany.mockResolvedValue(rows);
    const out = await service.ofSubmission(caller('RECRUITER'), SUBMISSION);
    expect(out).toEqual({
      answers: [
        { questionId: 'q1', question: 'Own a laptop?', answer: 'YES' },
        { questionId: 'q2', question: 'Years', answer: '1' },
        { questionId: 'q3', question: 'Notice', answer: '30' },
      ],
    });
    expect(out).not.toHaveProperty('score');
    expect(out).not.toHaveProperty('maxScore');
  });

  it('gives the Owner the scoring and the totals from the saved rows', async () => {
    const { service, prisma } = setup();
    prisma.prescreenAnswer.findMany.mockResolvedValue(rows);
    const out = await service.ofSubmission(caller('BOSS'), SUBMISSION);
    expect(out.score).toBe(5);
    expect(out.maxScore).toBe(8);
    expect(out.answers[1]).toEqual({
      questionId: 'q2',
      question: 'Years',
      answer: '1',
      met: false,
      maxScore: 3,
      scoreAwarded: 0,
    });
  });

  it('totals zero when nothing was answered', async () => {
    const { service, prisma } = setup();
    prisma.prescreenAnswer.findMany.mockResolvedValue([]);
    await expect(
      service.ofSubmission(caller('BOSS'), SUBMISSION),
    ).resolves.toEqual({ answers: [], score: 0, maxScore: 0 });
  });
});

describe('PrescreeningService extra branches', () => {
  it('update keeps an explicit zero score and a false mandatory (?? keeps falsy values)', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(
      question({ mandatory: true, expectedYes: true, score: 5 }),
    );
    await service.update(caller('BOSS'), REQ, QUESTION, {
      score: 0,
      mandatory: false,
    });
    expect(
      prisma.prescreenQuestion.update.mock.calls[0]?.[0].data,
    ).toMatchObject({ score: 0, mandatory: false, expectedYes: true });
  });

  it('update refuses turning a mandatory question into a knockout that is not mandatory', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(
      question({ mandatory: false, expectedYes: true }),
    );
    await expect(
      service.update(caller('BOSS'), REQ, QUESTION, { knockout: true }),
    ).rejects.toThrow('A knockout question must be mandatory.');
    expect(prisma.prescreenQuestion.update).not.toHaveBeenCalled();
  });

  it('create refuses a knockout the request did not mark mandatory, writing nothing', async () => {
    const { service, prisma, tx } = setup();
    const error = await service
      .create(caller('BOSS'), REQ, {
        text: 'Ready to relocate?',
        type: 'YES_NO',
        knockout: true,
        expectedYes: true,
      } as never)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'A knockout question must be mandatory.',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.prescreenQuestion.create).not.toHaveBeenCalled();
  });

  it('archive looks the question up on its own requirement only (another requirement is a 404)', async () => {
    const { service, prisma } = setup();
    prisma.prescreenQuestion.findFirst.mockResolvedValue(null);
    await expect(
      service.archive(caller('BOSS'), REQ, QUESTION),
    ).rejects.toThrow(NO_QUESTION);
    expect(prisma.prescreenQuestion.findFirst).toHaveBeenCalledWith({
      where: { id: QUESTION, requirementId: REQ, archivedAt: null },
    });
    expect(prisma.prescreenQuestion.update).not.toHaveBeenCalled();
  });

  it('recordAnswers saves a zero-score question that is met with maxScore 0 and scoreAwarded 0', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.findMany.mockResolvedValue([
      question({
        id: 'q-zero',
        text: 'Own a laptop?',
        mandatory: true,
        expectedYes: true,
        score: 0,
      }),
    ]);
    await service.recordAnswers(asTx(tx), REQ, SUBMISSION, [
      { questionId: 'q-zero', answer: 'yes' },
    ]);
    expect(tx.prescreenAnswer.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          met: true,
          maxScore: 0,
          scoreAwarded: 0,
          answer: 'YES',
        }),
      ],
    });
  });

  it('recordAnswers gives a question without a criterion a null met and no score', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.findMany.mockResolvedValue([
      question({ id: 'q-text', text: 'Notes', type: 'TEXT' }),
    ]);
    await service.recordAnswers(asTx(tx), REQ, SUBMISSION, [
      { questionId: 'q-text', answer: '  hello ' },
    ]);
    expect(tx.prescreenAnswer.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          answer: 'hello',
          met: null,
          scoreAwarded: 0,
        }),
      ],
    });
  });

  it('the vendor refusal for an unmet knockout never carries the question text', async () => {
    const { service, tx } = setup();
    tx.prescreenQuestion.findMany.mockResolvedValue([
      question({
        id: 'q-ko',
        text: 'Can join in 15 days?',
        mandatory: true,
        knockout: true,
        expectedYes: true,
      }),
    ]);
    const error = await service
      .recordAnswers(
        asTx(tx),
        REQ,
        SUBMISSION,
        [{ questionId: 'q-ko', answer: 'NO' }],
        true,
      )
      .catch((e: unknown) => e);
    expect((error as BadRequestException).message).not.toContain(
      'Can join in 15 days?',
    );
    expect(tx.prescreenAnswer.createMany).not.toHaveBeenCalled();
  });
});
