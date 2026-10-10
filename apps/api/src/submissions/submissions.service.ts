import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { STAGE_LABEL } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  candidateScope,
  requirementScope,
  submissionScope,
} from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateSubmissionDto } from './dto/create-submission.dto.js';
import type { ListSubmissionsQuery } from './dto/list-submissions.query.js';
import type { MoveSubmissionDto } from './dto/move-submission.dto.js';
import type {
  StageChangePage,
  SubmissionPage,
  SubmissionResponse,
} from './dto/submission.response.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const NOT_FOUND = 'This candidate was not found in the pipeline.';
export const NO_CANDIDATE = 'Choose one of your candidates.';
export const NO_REQUIREMENT = 'Choose a requirement you work on.';
export const NOT_OPEN = 'This requirement is not open.';
export const ALREADY_SUBMITTED =
  'This candidate is already in the pipeline for this requirement.';
export const MOVED_MEANWHILE =
  'Someone else just moved this candidate. Refresh to see the new stage.';

const PERSON = { select: { id: true, name: true } } as const;

/** The fields of `SubmissionResponse`, plus the latest stage-log row for `stageSince`. */
const SUBMISSION_SELECT = {
  id: true,
  stage: true,
  createdAt: true,
  candidate: {
    select: { id: true, code: true, name: true, currentCompany: true },
  },
  requirement: {
    select: {
      id: true,
      code: true,
      title: true,
      client: { select: { id: true, name: true } },
    },
  },
  owner: PERSON,
  stageChanges: {
    select: { createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
  },
} satisfies Prisma.SubmissionSelect;

type SubmissionRow = Prisma.SubmissionGetPayload<{
  select: typeof SUBMISSION_SELECT;
}>;

/** Submissions on the board: not archived, and neither is the candidate or the requirement. */
const ACTIVE: Prisma.SubmissionWhereInput = {
  archivedAt: null,
  candidate: { archivedAt: null },
  requirement: { archivedAt: null },
};

function toResponse(row: SubmissionRow): SubmissionResponse {
  const { stageChanges, createdAt, ...fields } = row;
  // Every submission gets a log row when it is created, so the fallback is only for old rows.
  const since = stageChanges[0]?.createdAt ?? createdAt;
  return {
    ...fields,
    stageSince: since.toISOString(),
    createdAt: createdAt.toISOString(),
  };
}

/** The `q` filter: candidate name, requirement title or client name contains the text. */
export function submissionSearch(q: string): Prisma.SubmissionWhereInput {
  const contains = { contains: q, mode: 'insensitive' } as const;
  return {
    OR: [
      { candidate: { name: contains } },
      { requirement: { title: contains } },
      { requirement: { client: { name: contains } } },
    ],
  };
}

/**
 * The candidate pipeline (T-304, D-032). A submission is one candidate put forward for one
 * requirement; its `stage` is the candidate's place in the pipeline for that job. Every stage
 * change writes a `submission_stage_changes` row in the same transaction.
 */
@Injectable()
export class SubmissionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListSubmissionsQuery,
  ): Promise<SubmissionPage> {
    const filters: Prisma.SubmissionWhereInput[] = [
      submissionScope(caller),
      ACTIVE,
    ];
    if (query.stage) filters.push({ stage: query.stage });
    if (query.q) filters.push(submissionSearch(query.q));
    const where: Prisma.SubmissionWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submission.findMany({
        where,
        select: SUBMISSION_SELECT,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.submission.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async findOne(caller: Caller, id: string): Promise<SubmissionResponse> {
    return toResponse(await this.visible(caller, id));
  }

  /**
   * Puts a candidate forward for a requirement at `INTERESTED`, owned by the caller, and writes
   * the first stage-log row (null → Interested) with it. The candidate and the requirement must
   * be active and in the caller's scope, and the requirement open (else 400). One submission per
   * candidate per requirement, whoever owns the first (409).
   */
  async create(
    caller: Caller,
    dto: CreateSubmissionDto,
  ): Promise<SubmissionResponse> {
    const candidate = await this.prisma.candidate.findFirst({
      where: {
        AND: [
          { id: dto.candidateId },
          candidateScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    if (!candidate) throw new BadRequestException(NO_CANDIDATE);
    const requirement = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id: dto.requirementId },
          requirementScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true, status: true },
    });
    if (!requirement) throw new BadRequestException(NO_REQUIREMENT);
    if (requirement.status !== 'OPEN') {
      throw new BadRequestException(NOT_OPEN);
    }
    const existing = await this.prisma.submission.findFirst({
      where: { candidateId: candidate.id, requirementId: requirement.id },
      select: { id: true },
    });
    if (existing) throw new ConflictException(ALREADY_SUBMITTED);

    try {
      const row = await this.prisma.submission.create({
        data: {
          candidateId: candidate.id,
          requirementId: requirement.id,
          ownerId: caller.id,
          stage: 'INTERESTED',
          stageChanges: {
            create: {
              fromStage: null,
              toStage: 'INTERESTED',
              changedById: caller.id,
            },
          },
        },
        select: SUBMISSION_SELECT,
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(ALREADY_SUBMITTED);
      }
      throw error;
    }
  }

  /**
   * Moves a submission to another stage and logs who, when, from, to and the note, together.
   * Any stage may follow any other (corrections included); the same stage is a 400. 404 outside
   * the caller's scope. A move racing another one gets 409: the update only applies while the
   * stage is still the one this request read.
   */
  async move(
    caller: Caller,
    id: string,
    dto: MoveSubmissionDto,
  ): Promise<SubmissionResponse> {
    const current = await this.visible(caller, id);
    if (current.stage === dto.stage) {
      throw new BadRequestException(
        `This candidate is already at ${STAGE_LABEL[dto.stage]}.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.submission.updateMany({
        where: { id, stage: current.stage },
        data: { stage: dto.stage },
      });
      if (count === 0) throw new ConflictException(MOVED_MEANWHILE);
      await tx.submissionStageChange.create({
        data: {
          submissionId: id,
          fromStage: current.stage,
          toStage: dto.stage,
          changedById: caller.id,
          note: dto.note ?? null,
        },
      });
    });
    return this.findOne(caller, id);
  }

  /** The stage log of one submission, newest first, paginated. */
  async stageChanges(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<StageChangePage> {
    await this.visible(caller, id);
    const where: Prisma.SubmissionStageChangeWhereInput = { submissionId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submissionStageChange.findMany({
        where,
        select: {
          id: true,
          fromStage: true,
          toStage: true,
          note: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.submissionStageChange.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** An active submission in the caller's scope, or 404 (out of scope looks like missing). */
  private async visible(caller: Caller, id: string): Promise<SubmissionRow> {
    const row = await this.prisma.submission.findFirst({
      where: { AND: [{ id }, submissionScope(caller), ACTIVE] },
      select: SUBMISSION_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }
}
