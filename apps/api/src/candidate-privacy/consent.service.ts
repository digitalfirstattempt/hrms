import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CONSENT_PURPOSES, type ConsentSourceShown } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  assertCandidateVisible,
  NO_CANDIDATE,
} from '../candidates/candidate-visible.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ConsentEventPage,
  ConsentEventResponse,
  ConsentSummaryResponse,
} from './dto/consent.response.js';
import type { CreateConsentDto } from './dto/create-consent.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

export const CONSENT_ERASED =
  'This candidate’s data was erased. Consent cannot be recorded.';
export const CONSENT_UNCHANGED =
  'The candidate’s answer for this is already recorded that way.';

const EVENT_SELECT = {
  id: true,
  purpose: true,
  status: true,
  source: true,
  note: true,
  createdAt: true,
  recordedBy: { select: { id: true, name: true } },
} satisfies Prisma.CandidateConsentEventSelect;

type EventRow = Prisma.CandidateConsentEventGetPayload<{
  select: typeof EVENT_SELECT;
}>;

function toEvent(row: EventRow): ConsentEventResponse {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/**
 * Candidate consent (T-839, F-106, D-261). Reading and recording follow the candidate's data scope (out of scope is 404,
 * Accounts 403 from the controller). Rows are only added; the newest row per purpose is the answer, and a vendor's
 * `vendorConsentAt` counts as a granted `PROCESSING` until staff record something newer. A row that repeats the current
 * answer is 409, so the log shows real changes. An erased candidate takes no more rows.
 */
@Injectable()
export class ConsentService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(
    caller: Caller,
    candidateId: string,
  ): Promise<ConsentSummaryResponse> {
    await assertCandidateVisible(this.prisma, caller, candidateId, false);
    const candidate = await this.prisma.candidate.findUniqueOrThrow({
      where: { id: candidateId },
      select: { vendorConsentAt: true, erasedAt: true },
    });
    const purposes = [];
    for (const purpose of CONSENT_PURPOSES) {
      const last = await this.prisma.candidateConsentEvent.findFirst({
        where: { candidateId, purpose },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: EVENT_SELECT,
      });
      if (last) {
        purposes.push({
          purpose,
          status: last.status,
          source: last.source as ConsentSourceShown,
          since: last.createdAt.toISOString(),
          note: last.note,
          recordedBy: last.recordedBy,
        });
      } else if (purpose === 'PROCESSING' && candidate.vendorConsentAt) {
        purposes.push({
          purpose,
          status: 'GRANTED' as const,
          source: 'VENDOR' as const,
          since: candidate.vendorConsentAt.toISOString(),
          note: null,
          recordedBy: null,
        });
      } else {
        purposes.push({
          purpose,
          status: null,
          source: null,
          since: null,
          note: null,
          recordedBy: null,
        });
      }
    }
    return {
      vendorConsentAt: candidate.vendorConsentAt?.toISOString() ?? null,
      purposes,
      erased: candidate.erasedAt !== null,
    };
  }

  async events(
    caller: Caller,
    candidateId: string,
    query: PaginationQuery,
  ): Promise<ConsentEventPage> {
    await assertCandidateVisible(this.prisma, caller, candidateId, false);
    const where = { candidateId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.candidateConsentEvent.findMany({
        where,
        select: EVENT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidateConsentEvent.count({ where }),
    ]);
    return {
      items: rows.map(toEvent),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async record(
    caller: Caller,
    candidateId: string,
    dto: CreateConsentDto,
  ): Promise<ConsentEventResponse> {
    await assertCandidateVisible(this.prisma, caller, candidateId, true);
    return this.prisma.$transaction(async (tx) => {
      // Serialise writers of one candidate, so two clicks cannot both pass the "unchanged" check.
      const rows = await tx.$queryRaw<{ erasedAt: Date | null }[]>`
        SELECT "erasedAt" FROM "candidates" WHERE "id" = ${candidateId} FOR UPDATE`;
      if (rows.length === 0) throw new NotFoundException(NO_CANDIDATE);
      if (rows[0].erasedAt) throw new ConflictException(CONSENT_ERASED);
      const last = await tx.candidateConsentEvent.findFirst({
        where: { candidateId, purpose: dto.purpose },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { status: true },
      });
      if (last?.status === dto.status)
        throw new ConflictException(CONSENT_UNCHANGED);
      const row = await tx.candidateConsentEvent.create({
        data: {
          candidateId,
          purpose: dto.purpose,
          status: dto.status,
          source: dto.source,
          note: dto.note ?? null,
          recordedById: caller.id,
        },
        select: EVENT_SELECT,
      });
      return toEvent(row);
    });
  }
}
