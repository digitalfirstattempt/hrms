import {
  PRESCREEN_QUESTION_TYPE_LABEL,
  MAX_PRESCREEN_QUESTIONS,
  canSeePrescreenCriteria,
} from '@fa/shared';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { requirementScope, submissionScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreatePrescreenQuestionDto } from './dto/create-prescreen-question.dto.js';
import type { PrescreenAnswerDto } from './dto/prescreen-answer.dto.js';
import type {
  PrescreenQuestionPage,
  PrescreenQuestionResponse,
  SubmissionPrescreenResponse,
} from './dto/prescreen.response.js';
import type { UpdatePrescreenQuestionDto } from './dto/update-prescreen-question.dto.js';
import {
  meetsCriterion,
  normalizeAnswer,
  questionProblem,
} from './evaluate.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

export const NO_REQUIREMENT = 'This requirement was not found.';
export const REQUIRES_SCREENING =
  'This requirement has required pre-screening questions. Put the candidate forward from Add to pipeline.';
export const CANNOT_PUT_FORWARD =
  'This candidate cannot be put forward for this requirement.';
export const NO_QUESTION = 'This question was not found.';

/** Columns every role reads; the answer key is added per caller by `questionSelect`. */
function questionSelect(caller: Pick<Caller, 'role'>) {
  const key = canSeePrescreenCriteria(caller.role);
  return {
    id: true,
    text: true,
    type: true,
    mandatory: true,
    knockout: key,
    expectedYes: key,
    minNumber: key,
    score: key,
  } satisfies Prisma.PrescreenQuestionSelect;
}

/**
 * Job-specific pre-screening (T-888, F-155, D-161). A requirement carries up to
 * `MAX_PRESCREEN_QUESTIONS` live questions. Putting a candidate forward answers them: every
 * mandatory one must be answered, each answer is scored, and a knockout the answer does not meet
 * refuses the submission. Reads and writes follow `requirementScope`.
 */
@Injectable()
export class PrescreeningService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    requirementId: string,
    query: PaginationQuery,
  ): Promise<PrescreenQuestionPage> {
    await this.requirement(caller, requirementId, true);
    const where: Prisma.PrescreenQuestionWhereInput = {
      requirementId,
      archivedAt: null,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.prescreenQuestion.findMany({
        where,
        select: questionSelect(caller),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.prescreenQuestion.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async create(
    caller: Caller,
    requirementId: string,
    dto: CreatePrescreenQuestionDto,
  ): Promise<PrescreenQuestionResponse> {
    await this.requirement(caller, requirementId, false);
    const data = {
      text: dto.text,
      type: dto.type,
      mandatory: dto.mandatory ?? false,
      knockout: dto.knockout ?? false,
      expectedYes: dto.expectedYes ?? null,
      minNumber: dto.minNumber ?? null,
      score: dto.score ?? 0,
    };
    const problem = questionProblem(data);
    if (problem) throw new BadRequestException(problem);
    return this.prisma.$transaction(async (tx) => {
      // Row lock: two adds at once would both pass the count below (the pattern of `RequirementsService.update`).
      await this.lockRequirement(tx, requirementId);
      const live = await tx.prescreenQuestion.count({
        where: { requirementId, archivedAt: null },
      });
      if (live >= MAX_PRESCREEN_QUESTIONS) {
        throw new BadRequestException(
          `A requirement can have at most ${MAX_PRESCREEN_QUESTIONS} pre-screening questions.`,
        );
      }
      return tx.prescreenQuestion.create({
        data: { ...data, requirementId },
        select: questionSelect(caller),
      });
    });
  }

  async update(
    caller: Caller,
    requirementId: string,
    questionId: string,
    dto: UpdatePrescreenQuestionDto,
  ): Promise<PrescreenQuestionResponse> {
    await this.requirement(caller, requirementId, false);
    const current = await this.liveQuestion(requirementId, questionId);
    const data = {
      type: current.type,
      text: dto.text ?? current.text,
      mandatory: dto.mandatory ?? current.mandatory,
      knockout: dto.knockout ?? current.knockout,
      expectedYes:
        dto.expectedYes === undefined ? current.expectedYes : dto.expectedYes,
      minNumber:
        dto.minNumber === undefined ? current.minNumber : dto.minNumber,
      score: dto.score ?? current.score,
    };
    const problem = questionProblem(data);
    if (problem) throw new BadRequestException(problem);
    const { type: _type, ...changes } = data;
    return this.prisma.prescreenQuestion.update({
      // Still live: a question archived since the read above is not edited (P2025, a 404).
      where: { id: questionId, archivedAt: null },
      data: changes,
      select: questionSelect(caller),
    });
  }

  /** Archives a question: it leaves the list and the next submission; answers already given keep their copy of it. */
  async archive(
    caller: Caller,
    requirementId: string,
    questionId: string,
  ): Promise<PrescreenQuestionResponse> {
    await this.requirement(caller, requirementId, false);
    await this.liveQuestion(requirementId, questionId);
    return this.prisma.prescreenQuestion.update({
      // Still live: a question archived since the read above keeps its first archivedAt (P2025, a 404).
      where: { id: questionId, archivedAt: null },
      data: { archivedAt: new Date() },
      select: questionSelect(caller),
    });
  }

  /**
   * For a submit path that cannot ask the questions (lead assignment, vendor portal): 400 when the
   * requirement has live mandatory questions (a knockout is always mandatory), so the checks are
   * never skipped. A requirement with only optional questions passes, and its answers stay blank.
   */
  async assertNoRequiredQuestions(
    db: Prisma.TransactionClient,
    requirementId: string,
  ): Promise<void> {
    await this.lockRequirement(db, requirementId);
    const required = await db.prescreenQuestion.count({
      where: { requirementId, archivedAt: null, mandatory: true },
    });
    if (required > 0) throw new BadRequestException(REQUIRES_SCREENING);
  }

  /**
   * Checks and saves the answers for a submission just created in `db`: one row per live
   * question, blank when a non-mandatory question was skipped. Throws a 400 (the caller's
   * transaction then rolls the submission back) for an answer to an unknown or repeated
   * question, an answer that does not fit its type, a mandatory question left blank, or a
   * knockout that is not met. A requirement with no questions saves nothing. The caller took
   * `lockRequirement` before it inserted the submission, so the questions read here are the ones in force.
   */
  async recordAnswers(
    db: Prisma.TransactionClient,
    requirementId: string,
    submissionId: string,
    answers: PrescreenAnswerDto[],
    hideKnockout = false,
  ): Promise<void> {
    const questions = await db.prescreenQuestion.findMany({
      where: { requirementId, archivedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const byId = new Map(questions.map((q) => [q.id, q]));
    const given = new Map<string, string>();
    for (const a of answers) {
      if (!byId.has(a.questionId)) {
        throw new BadRequestException(
          'The questions for this requirement changed. Reload them and answer again.',
        );
      }
      if (given.has(a.questionId)) {
        throw new BadRequestException('Answer each question once.');
      }
      given.set(a.questionId, a.answer);
    }
    const rows = questions.map((q) => {
      const answer = normalizeAnswer(q.type, given.get(q.id) ?? '');
      if (answer === null) {
        throw new BadRequestException(
          `Answer “${q.text}” as ${PRESCREEN_QUESTION_TYPE_LABEL[q.type].toLowerCase()}.`,
        );
      }
      const met = meetsCriterion(q, answer);
      return {
        question: q,
        answer,
        met,
        scoreAwarded: met ? q.score : 0,
      };
    });
    const missing = rows.filter((r) => r.question.mandatory && r.answer === '');
    if (missing.length > 0) {
      throw new BadRequestException(
        `Answer the required questions first: ${missing.map((r) => `“${r.question.text}”`).join(', ')}.`,
      );
    }
    const knocked = rows.find((r) => r.question.knockout && r.met === false);
    if (knocked && hideKnockout) {
      // A vendor is outside the agency: it never learns which question is a must-have (D-181).
      throw new BadRequestException(CANNOT_PUT_FORWARD);
    }
    if (knocked) {
      throw new BadRequestException(
        `This candidate does not meet a must-have: “${knocked.question.text}”. They cannot be put forward for this requirement.`,
      );
    }
    if (rows.length === 0) return;
    await db.prescreenAnswer.createMany({
      data: rows.map((r) => ({
        submissionId,
        questionId: r.question.id,
        questionText: r.question.text,
        answer: r.answer,
        met: r.met,
        maxScore: r.question.score,
        scoreAwarded: r.scoreAwarded,
      })),
    });
  }

  /** The answers of a submission the caller can see, or 404. Totals come from the saved rows. */
  async ofSubmission(
    caller: Caller,
    submissionId: string,
  ): Promise<SubmissionPrescreenResponse> {
    const visible = await this.prisma.submission.findFirst({
      where: { AND: [{ id: submissionId }, submissionScope(caller)] },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException(NO_SUBMISSION);
    const rows = await this.prisma.prescreenAnswer.findMany({
      where: { submissionId },
      select: {
        questionId: true,
        questionText: true,
        answer: true,
        met: true,
        maxScore: true,
        scoreAwarded: true,
      },
      // The order the questions were asked in; the rows of one submission share a timestamp.
      orderBy: [{ question: { createdAt: 'asc' } }, { questionId: 'asc' }],
      take: MAX_PRESCREEN_QUESTIONS,
    });
    // The scoring shows the answer key, so it is for the roles that see the key (D-161).
    if (!canSeePrescreenCriteria(caller.role)) {
      return {
        answers: rows.map((r) => ({
          questionId: r.questionId,
          question: r.questionText,
          answer: r.answer,
        })),
      };
    }
    return {
      answers: rows.map(({ questionText, ...r }) => ({
        ...r,
        question: questionText,
      })),
      score: rows.reduce((sum, r) => sum + r.scoreAwarded, 0),
      maxScore: rows.reduce((sum, r) => sum + r.maxScore, 0),
    };
  }

  /** A requirement in the caller's scope, active unless `archivedToo`, or 404 (out of scope looks like missing). */
  private async requirement(
    caller: Caller,
    id: string,
    archivedToo: boolean,
  ): Promise<void> {
    const row = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id },
          requirementScope(caller),
          archivedToo ? {} : { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(NO_REQUIREMENT);
  }

  /**
   * Row lock on the requirement (Prisma can't express it): adding a question and putting a candidate forward run one
   * after the other. Take it before inserting any row that points at the requirement. The insert's foreign key takes
   * `FOR KEY SHARE` on it, so two transactions that insert first and lock second wait for each other: a deadlock
   * (T-2565). `NO KEY` because the key never changes, so other inserts that point at the requirement do not wait.
   */
  async lockRequirement(
    db: Prisma.TransactionClient,
    id: string,
  ): Promise<void> {
    await db.$queryRaw`SELECT "id" FROM "requirements" WHERE "id" = ${id} FOR NO KEY UPDATE`;
  }

  private async liveQuestion(requirementId: string, id: string) {
    const row = await this.prisma.prescreenQuestion.findFirst({
      where: { id, requirementId, archivedAt: null },
    });
    if (!row) throw new NotFoundException(NO_QUESTION);
    return row;
  }
}
