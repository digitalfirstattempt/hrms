import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { dailyFeedbackScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateFeedbackDto } from './dto/create-feedback.dto.js';
import type {
  FeedbackPage,
  FeedbackResponse,
} from './dto/feedback.response.js';
import type { ListFeedbackQuery } from './dto/list-feedback.query.js';
import type { ReviewFeedbackDto } from './dto/review-feedback.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const ONE_PER_DAY =
  "You have already sent today's feedback. Send the next one tomorrow.";

/** The fields of `FeedbackResponse`. */
const FEEDBACK_SELECT = {
  id: true,
  date: true,
  body: true,
  author: { select: { id: true, name: true } },
  reply: true,
  reviewedBy: { select: { id: true, name: true } },
  reviewedAt: true,
  createdAt: true,
} satisfies Prisma.DailyFeedbackSelect;

type FeedbackRow = Prisma.DailyFeedbackGetPayload<{
  select: typeof FEEDBACK_SELECT;
}>;

/** The business day in India for an instant, as `YYYY-MM-DD` (`en-CA` formats dates that way). */
const KOLKATA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function businessDay(now: Date): string {
  return KOLKATA_DAY.format(now);
}

function toResponse(row: FeedbackRow): FeedbackResponse {
  return {
    ...row,
    date: row.date.toISOString().slice(0, 10),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class FeedbackService {
  constructor(private readonly prisma: PrismaService) {}

  /** Feedback the caller can see (`dailyFeedbackScope`), newest day first. */
  async list(user: Caller, query: ListFeedbackQuery): Promise<FeedbackPage> {
    const filters: Prisma.DailyFeedbackWhereInput[] = [
      dailyFeedbackScope(user),
    ];
    if (query.status === 'PENDING') filters.push({ reviewedAt: null });
    if (query.status === 'REVIEWED')
      filters.push({ reviewedAt: { not: null } });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [{ body: contains }, { author: { name: contains } }],
      });
    }
    const where: Prisma.DailyFeedbackWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.dailyFeedback.findMany({
        where,
        select: FEEDBACK_SELECT,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.dailyFeedback.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Saves the caller's update for today (Asia/Kolkata). One per day. */
  async create(
    user: Caller,
    dto: CreateFeedbackDto,
    now = new Date(),
  ): Promise<FeedbackResponse> {
    const date = new Date(`${businessDay(now)}T00:00:00.000Z`);
    const existing = await this.prisma.dailyFeedback.findFirst({
      where: { authorId: user.id, date },
      select: { id: true },
    });
    if (existing) throw new ConflictException(ONE_PER_DAY);
    try {
      const row = await this.prisma.dailyFeedback.create({
        data: { authorId: user.id, date, body: dto.body },
        select: FEEDBACK_SELECT,
      });
      return toResponse(row);
    } catch (error) {
      // Two sends at once both pass the check; the unique (author, date) index stops the second.
      if (isUniqueViolation(error)) throw new ConflictException(ONE_PER_DAY);
      throw error;
    }
  }

  /**
   * A reviewer (TL, Manager or Owner) marks feedback in their `dailyFeedbackScope` reviewed, with
   * an optional reply. Outside the scope, or their own, is a 404; reviewing twice is a 409.
   */
  async review(
    user: Caller,
    id: string,
    dto: ReviewFeedbackDto,
  ): Promise<FeedbackResponse> {
    const found = await this.prisma.dailyFeedback.findFirst({
      where: {
        AND: [{ id }, dailyFeedbackScope(user), { authorId: { not: user.id } }],
      },
      select: { reviewedAt: true },
    });
    if (!found) throw new NotFoundException('This feedback was not found.');
    if (found.reviewedAt) {
      throw new ConflictException('This feedback has already been reviewed.');
    }
    // `reviewedAt: null` again, so a review racing this one updates nothing instead of overwriting.
    const { count } = await this.prisma.dailyFeedback.updateMany({
      where: { id, reviewedAt: null },
      data: {
        reply: dto.reply ?? null,
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
    });
    if (count === 0) {
      throw new ConflictException('This feedback has already been reviewed.');
    }
    const row = await this.prisma.dailyFeedback.findUniqueOrThrow({
      where: { id },
      select: FEEDBACK_SELECT,
    });
    return toResponse(row);
  }
}
