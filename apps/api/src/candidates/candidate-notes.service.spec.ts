import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { candidateScope, candidateWriteScope } from '../common/data-scope.js';
import {
  CandidateNotesService,
  NO_NOTE,
  NOT_YOUR_NOTE,
} from './candidate-notes.service.js';
import { NO_CANDIDATE } from './candidate-visible.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const CAND = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const NOTE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const caller = {
  id: ME,
  role: 'RECRUITER' as const,
  reportsToId: OTHER,
  agencyId: AGENCY,
};
const created = new Date('2026-12-05T18:30:00.000Z');

const NOTE_SELECT = {
  id: true,
  body: true,
  createdAt: true,
  author: { select: { id: true, name: true } },
};

function row(authorId = ME) {
  return {
    id: NOTE,
    body: 'Called, will revert Monday',
    createdAt: created,
    author: { id: authorId, name: 'Deepa' },
  };
}

function setup(opts: { visible?: boolean } = {}) {
  const prisma = {
    candidate: {
      findFirst: vi.fn(async () =>
        opts.visible === false ? null : { id: CAND },
      ),
    },
    candidateNote: {
      findMany: vi.fn(async () => [row()]),
      count: vi.fn(async () => 1),
      create: vi.fn(async () => row()),
      findFirst: vi.fn(async () => row()),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const service = new CandidateNotesService(prisma as unknown as PrismaService);
  return { prisma, service };
}

describe('CandidateNotesService.list', () => {
  it('reads unarchived notes newest first, with the same where for the count', async () => {
    const { prisma, service } = setup();
    const out = await service.list(caller, CAND, {
      page: 2,
      pageSize: 10,
    });
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CAND }, candidateScope(caller), {}] },
      select: { id: true },
    });
    const where = { candidateId: CAND, archivedAt: null };
    expect(prisma.candidateNote.findMany).toHaveBeenCalledWith({
      where,
      select: NOTE_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(prisma.candidateNote.count).toHaveBeenCalledWith({ where });
    expect(out).toEqual({
      items: [
        {
          id: NOTE,
          body: 'Called, will revert Monday',
          createdAt: '2026-12-05T18:30:00.000Z',
          author: { id: ME, name: 'Deepa' },
        },
      ],
      total: 1,
      page: 2,
      pageSize: 10,
    });
  });

  it('returns empty items and the real total for a page past the end', async () => {
    const { prisma, service } = setup();
    prisma.candidateNote.findMany.mockResolvedValue([]);
    prisma.candidateNote.count.mockResolvedValue(3);
    const out = await service.list(caller, CAND, { page: 9, pageSize: 20 });
    expect(out).toEqual({ items: [], total: 3, page: 9, pageSize: 20 });
    expect(prisma.candidateNote.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 160, take: 20 }),
    );
  });

  it('is 404 for a candidate outside scope and reads no notes', async () => {
    const { prisma, service } = setup({ visible: false });
    await expect(
      service.list(caller, CAND, { page: 1, pageSize: 20 }),
    ).rejects.toThrow(new NotFoundException(NO_CANDIDATE));
    expect(prisma.candidateNote.findMany).not.toHaveBeenCalled();
    expect(prisma.candidateNote.count).not.toHaveBeenCalled();
  });
});

describe('CandidateNotesService.add', () => {
  it('writes the note with the caller as author and returns it', async () => {
    const { prisma, service } = setup();
    const out = await service.add(caller, CAND, {
      body: 'Called, will revert Monday',
    });
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: CAND }, candidateWriteScope(caller), { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(prisma.candidateNote.create).toHaveBeenCalledWith({
      data: {
        candidateId: CAND,
        authorId: ME,
        body: 'Called, will revert Monday',
      },
      select: NOTE_SELECT,
    });
    expect(out.author).toEqual({ id: ME, name: 'Deepa' });
    expect(out.createdAt).toBe('2026-12-05T18:30:00.000Z');
  });

  it('is refused (404) for an archived or out-of-scope candidate and writes nothing', async () => {
    const { prisma, service } = setup({ visible: false });
    await expect(service.add(caller, CAND, { body: 'x' })).rejects.toThrow(
      new NotFoundException(NO_CANDIDATE),
    );
    expect(prisma.candidateNote.create).not.toHaveBeenCalled();
  });
});

describe('CandidateNotesService.archive', () => {
  it('hides the caller’s own note with a guarded updateMany', async () => {
    const { prisma, service } = setup();
    const out = await service.archive(caller, CAND, NOTE);
    expect(prisma.candidateNote.findFirst).toHaveBeenCalledWith({
      where: { id: NOTE, candidateId: CAND, archivedAt: null },
      select: NOTE_SELECT,
    });
    expect(prisma.candidateNote.updateMany).toHaveBeenCalledWith({
      where: { id: NOTE, archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: ME },
    });
    expect(out.id).toBe(NOTE);
  });

  it('is 404 for a missing, hidden or other-candidate note and writes nothing', async () => {
    const { prisma, service } = setup();
    prisma.candidateNote.findFirst.mockResolvedValue(null as never);
    await expect(service.archive(caller, CAND, NOTE)).rejects.toThrow(
      new NotFoundException(NO_NOTE),
    );
    expect(prisma.candidateNote.updateMany).not.toHaveBeenCalled();
  });

  it.each(['RECRUITER', 'BOSS'] as const)(
    'is 403 for someone else’s note, even for %s, and writes nothing',
    async (role) => {
      const { prisma, service } = setup();
      prisma.candidateNote.findFirst.mockResolvedValue(row(OTHER) as never);
      await expect(
        service.archive({ ...caller, role }, CAND, NOTE),
      ).rejects.toThrow(new ForbiddenException(NOT_YOUR_NOTE));
      expect(prisma.candidateNote.updateMany).not.toHaveBeenCalled();
    },
  );

  it('is 404 when a concurrent archive won (count 0)', async () => {
    const { prisma, service } = setup();
    prisma.candidateNote.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(caller, CAND, NOTE)).rejects.toThrow(
      new NotFoundException(NO_NOTE),
    );
  });

  it('is refused before any note lookup when the candidate is archived or out of scope', async () => {
    const { prisma, service } = setup({ visible: false });
    await expect(service.archive(caller, CAND, NOTE)).rejects.toThrow(
      new NotFoundException(NO_CANDIDATE),
    );
    expect(prisma.candidateNote.findFirst).not.toHaveBeenCalled();
    expect(prisma.candidateNote.updateMany).not.toHaveBeenCalled();
  });
});
