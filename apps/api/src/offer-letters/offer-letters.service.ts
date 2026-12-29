import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  OFFER_LETTER_DEFAULT_BODY,
  OFFER_LETTER_STAGE,
  renderTemplate,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  offerLetterScope,
  offerLetterWriteScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { pageArgs } from '../common/pagination.query.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import type { CreateOfferLetterDto } from './dto/create-offer-letter.dto.js';
import type { ListOfferLettersQuery } from './dto/list-offer-letters.query.js';
import type {
  OfferLetterPage,
  OfferLetterResponse,
} from './dto/offer-letter.response.js';
import { renderOfferBody } from './offer-letter-text.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This offer letter was not found.';
export const NOT_SELECTED =
  'An offer letter can be prepared only for a selected candidate.';
export const PAST_DATE = "The joining date can't be in the past.";
export const nothingChanged = (version: number) =>
  `Nothing changed since version ${version}. Change a value or the text to save a new version.`;

const OFFER_LETTER_SELECT = {
  id: true,
  submissionId: true,
  version: true,
  joiningDate: true,
  designation: true,
  annualCtcPaise: true,
  candidateName: true,
  clientName: true,
  jobTitle: true,
  body: true,
  createdBy: { select: { id: true, name: true } },
  createdAt: true,
} satisfies Prisma.OfferLetterSelect;

type OfferLetterRow = Prisma.OfferLetterGetPayload<{
  select: typeof OFFER_LETTER_SELECT;
}>;

function toResponse(row: OfferLetterRow): OfferLetterResponse {
  const joiningDate = fromDbDate(row.joiningDate) as string;
  return {
    ...row,
    joiningDate,
    renderedBody: renderOfferBody(row.body, { ...row, joiningDate }),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Offer letters (T-785, D-120): prepared for a candidate at Selected, stored, previewed and downloaded as
 * a PDF; mailed by `OfferLetterEmailsService` (T-790, D-123). Each save is a new version row, so an edit keeps the earlier letters. Rows
 * follow `offerLetterScope` (the candidate's submission): a Recruiter reaches only their own candidates,
 * and a candidate outside the caller's scope is a 404.
 */
@Injectable()
export class OfferLettersService {
  constructor(private readonly prisma: PrismaService) {}

  /** The versions of one candidate's letter, newest first. */
  async list(
    caller: Caller,
    query: ListOfferLettersQuery,
  ): Promise<OfferLetterPage> {
    const where: Prisma.OfferLetterWhereInput = {
      AND: [
        offerLetterScope(caller),
        { submission: LIVE_SUBMISSION },
        { submissionId: query.submissionId },
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.offerLetter.findMany({
        where,
        select: OFFER_LETTER_SELECT,
        orderBy: [{ version: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.offerLetter.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async findOne(
    caller: Caller,
    id: string,
    forWrite = false,
  ): Promise<OfferLetterResponse> {
    const row = await this.prisma.offerLetter.findFirst({
      where: {
        AND: [
          { id },
          forWrite ? offerLetterWriteScope(caller) : offerLetterScope(caller),
          { submission: LIVE_SUBMISSION },
        ],
      },
      select: OFFER_LETTER_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  /**
   * The letter for its PDF download (T-2211f, D-22211f): `findOne`'s scope, then one OFFER_LETTER read row naming the
   * candidate, with the letter's id in `recordId`. Opening the letter on screen is not logged; the file is.
   */
  async forPdf(caller: Caller, id: string): Promise<OfferLetterResponse> {
    const letter = await this.findOne(caller, id);
    const { candidateId } = await this.prisma.submission.findUniqueOrThrow({
      where: { id: letter.submissionId },
      select: { candidateId: true },
    });
    await recordSensitiveRead(
      this.prisma,
      caller.id,
      'OFFER_LETTER',
      { candidateId },
      letter.id,
    );
    return letter;
  }

  /**
   * Saves the next version of a candidate's letter. 404 outside the caller's scope, 400 unless the stage is
   * Selected, for a joining date in the past, and when nothing differs from the latest version. The names
   * are copied from the candidate, job, client and agency (`{{agencyName}}` in the text, T-2508d) as they are now. The submission row is locked so two
   * saves at once take two version numbers, and the stage is read again under the lock.
   */
  async create(
    caller: Caller,
    dto: CreateOfferLetterDto,
  ): Promise<OfferLetterResponse> {
    const found = await this.prisma.submission.findFirst({
      where: {
        AND: [
          { id: dto.submissionId },
          submissionWriteScope(caller),
          LIVE_SUBMISSION,
        ],
      },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(NO_SUBMISSION);
    if (dto.joiningDate < indiaDay(new Date())) {
      throw new BadRequestException(PAST_DATE);
    }
    const joiningDate = toDbDate(dto.joiningDate);

    const id = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "submissions" WHERE "id" = ${found.id} FOR UPDATE`;
      const submission = await tx.submission.findUniqueOrThrow({
        where: { id: found.id },
        select: {
          stage: true,
          candidate: { select: { name: true } },
          requirement: {
            select: {
              title: true,
              client: {
                select: { name: true, agency: { select: { name: true } } },
              },
            },
          },
        },
      });
      if (submission.stage !== OFFER_LETTER_STAGE) {
        throw new BadRequestException(NOT_SELECTED);
      }
      // The agency's name is written into the stored text, like the names copied below, so a saved version never changes.
      const body = renderTemplate(dto.body ?? OFFER_LETTER_DEFAULT_BODY, {
        agencyName: submission.requirement.client.agency.name,
      });
      const latest = await tx.offerLetter.findFirst({
        where: { submissionId: found.id },
        orderBy: { version: 'desc' },
      });
      if (
        latest &&
        latest.joiningDate.getTime() === joiningDate.getTime() &&
        latest.designation === dto.designation &&
        latest.annualCtcPaise === dto.annualCtcPaise &&
        latest.body === body
      ) {
        throw new BadRequestException(nothingChanged(latest.version));
      }
      const created = await tx.offerLetter.create({
        data: {
          submissionId: found.id,
          version: (latest?.version ?? 0) + 1,
          joiningDate,
          designation: dto.designation,
          annualCtcPaise: dto.annualCtcPaise,
          body,
          candidateName: submission.candidate.name,
          clientName: submission.requirement.client.name,
          jobTitle: submission.requirement.title,
          createdById: caller.id,
        },
        select: { id: true },
      });
      return created.id;
    });
    return this.findOne(caller, id);
  }
}
