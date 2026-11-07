import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertCandidateVisible } from './candidate-visible.js';
import type {
  CandidateNotePage,
  CandidateNoteResponse,
} from './dto/candidate-note.response.js';
import type { CreateCandidateNoteDto } from './dto/create-candidate-note.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOTE_SELECT = {
  id: true,
  body: true,
  createdAt: true,
  author: { select: { id: true, name: true } },
} satisfies Prisma.CandidateNoteSelect;

type NoteRow = Prisma.CandidateNoteGetPayload<{ select: typeof NOTE_SELECT }>;

export const NO_NOTE = 'This note was not found.';
export const NOT_YOUR_NOTE = 'Only the person who wrote a note can archive it.';

function toResponse(row: NoteRow): CandidateNoteResponse {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/**
 * Candidate notes (T-793, F-030, D-127; T-809, D-142): a dated log beside the profile. A note
 * follows its candidate's data scope (`candidateScope`; out of scope is 404), so everyone who sees
 * the candidate sees the notes. Reading works for an archived candidate, adding and archiving a note
 * do not. The author is always the caller. A note is never edited; only its author archives it, and
 * an archived note is hidden.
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
    await assertCandidateVisible(this.prisma, caller, candidateId, false);
    const where: Prisma.CandidateNoteWhereInput = {
      candidateId,
      archivedAt: null,
    };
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
    await assertCandidateVisible(this.prisma, caller, candidateId, true);
    const row = await this.prisma.candidateNote.create({
      data: { candidateId, authorId: caller.id, body: dto.body },
      select: NOTE_SELECT,
    });
    return toResponse(row);
  }

  /** Hides one of the caller's own notes. Someone else's note is 403, a hidden or missing one 404. */
  async archive(
    caller: Caller,
    candidateId: string,
    noteId: string,
  ): Promise<CandidateNoteResponse> {
    await assertCandidateVisible(this.prisma, caller, candidateId, true);
    const note = await this.prisma.candidateNote.findFirst({
      where: { id: noteId, candidateId, archivedAt: null },
      select: NOTE_SELECT,
    });
    if (!note) throw new NotFoundException(NO_NOTE);
    if (note.author.id !== caller.id)
      throw new ForbiddenException(NOT_YOUR_NOTE);
    // Guarded on `archivedAt`, so two archives at once cannot both succeed.
    const { count } = await this.prisma.candidateNote.updateMany({
      where: { id: noteId, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: caller.id },
    });
    if (count === 0) throw new NotFoundException(NO_NOTE);
    return toResponse(note);
  }
}
