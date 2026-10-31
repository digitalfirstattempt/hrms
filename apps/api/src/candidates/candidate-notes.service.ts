import { Injectable, NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { candidateScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CandidateNotePage,
  CandidateNoteResponse,
} from './dto/candidate-note.response.js';
import type { CreateCandidateNoteDto } from './dto/create-candidate-note.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

const NOTE_SELECT = {
  id: true,
  body: true,
  createdAt: true,
  author: { select: { id: true, name: true } },
} satisfies Prisma.CandidateNoteSelect;

type NoteRow = Prisma.CandidateNoteGetPayload<{ select: typeof NOTE_SELECT }>;

const NOT_FOUND = 'This candidate was not found.';

function toResponse(row: NoteRow): CandidateNoteResponse {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/**
 * Candidate notes (T-793, F-030, D-127): a dated, append-only log beside the profile. A note
 * follows its candidate's data scope (`candidateScope`; out of scope is 404). Reading works for an
 * archived candidate, adding does not. The author is always the caller.
 */
@Injectable()
export class CandidateNotesService {
  constructor(private readonly prisma: PrismaService) {}

  /** The candidate's notes, newest first. */
  async list(
    caller: Caller,
    candidateId: string,
    query: PaginationQuery,
  ): Promise<CandidateNotePage> {
    await this.visible(caller, candidateId, false);
    const where: Prisma.CandidateNoteWhereInput = { candidateId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.candidateNote.findMany({
        where,
        select: NOTE_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidateNote.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async add(
    caller: Caller,
    candidateId: string,
    dto: CreateCandidateNoteDto,
  ): Promise<CandidateNoteResponse> {
    await this.visible(caller, candidateId, true);
    const row = await this.prisma.candidateNote.create({
      data: { candidateId, authorId: caller.id, body: dto.body },
      select: NOTE_SELECT,
    });
    return toResponse(row);
  }

  /** 404 unless the candidate is in the caller's scope (and, for a write, not archived). */
  private async visible(
    caller: Caller,
    candidateId: string,
    forWrite: boolean,
  ): Promise<void> {
    const row = await this.prisma.candidate.findFirst({
      where: {
        AND: [
          { id: candidateId },
          candidateScope(caller),
          forWrite ? { archivedAt: null } : {},
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
  }
}
