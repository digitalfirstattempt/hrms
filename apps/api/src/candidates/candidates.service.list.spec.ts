import { BadRequestException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { candidateScope } from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CandidatesService } from './candidates.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const, reportsToId: null };
const recruiter = { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER' as const, reportsToId: 'tl1' };

const defs = [
  { id: 'f-num', label: 'Rating', type: 'NUMBER', options: [] },
  { id: 'f-text', label: 'Languages', type: 'TEXT', options: [] },
];

function row(id: string, custom: Record<string, unknown> = {}) {
  return {
    id,
    code: 1,
    name: `Cand ${id}`,
    customFields: custom,
    createdAt: new Date('2026-11-05T00:00:00Z'),
    archivedAt: null,
  };
}

function build() {
  const prisma = {
    candidate: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
    },
    candidateField: { findMany: vi.fn().mockResolvedValue(defs) },
    $transaction: vi.fn((arg: unknown) => Promise.all(arg as Promise<unknown>[])),
  };
  const svc = new CandidatesService(
    prisma as unknown as PrismaService,
    {} as FileStorageService,
    { assertWithin: vi.fn() } as never,
  );
  return { svc, prisma };
}

const q = { page: 1, pageSize: 2 };

describe('CandidatesService.list custom field filter and sort', () => {
  it('asks for the field when only a value is given, naming the field in the error', async () => {
    const { svc } = build();
    await expect(svc.list(owner, { ...q, customValue: '5' } as never)).rejects.toMatchObject({
      response: { fields: { customField: ['Choose the field to filter by.'] } },
    });
    await expect(svc.list(owner, { ...q, customValue: '5' } as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a filter or sort on a field that is gone or hidden from the role', async () => {
    const { svc } = build();
    await expect(svc.list(owner, { ...q, customField: 'nope', customValue: 'x' } as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.list(owner, { ...q, sortField: 'nope' } as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reads the live fields of the role and filters on the chosen one', async () => {
    const { svc, prisma } = build();
    await svc.list(recruiter, { ...q, customField: 'f-num', customValue: '5' } as never);
    expect(prisma.candidateField.findMany).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, archivedAt: null, NOT: { hiddenFromRoles: { has: 'RECRUITER' } } },
      select: { id: true, label: true, type: true, options: true },
    });
    const where = (prisma.candidate.findMany.mock.calls[0]![0] as { where: { AND: object[] } }).where;
    expect(where.AND[0]).toEqual(candidateScope(recruiter));
    expect(where.AND.at(-1)).toHaveProperty('customFields');
  });

  it('does not read fields when no custom filter or sort is asked', async () => {
    const { svc, prisma } = build();
    await svc.list(owner, { ...q, ownerId: 'u1', maxNoticePeriodDays: 30, location: 'Pune', q: 'dee' } as never);
    expect(prisma.candidateField.findMany).not.toHaveBeenCalled();
    const where = (prisma.candidate.findMany.mock.calls[0]![0] as { where: { AND: object[] } }).where;
    expect(where.AND).toContainEqual({ ownerId: 'u1' });
    expect(where.AND).toContainEqual({ noticePeriodDays: { lte: 30 } });
  });

  it('sorts by the field ascending with missing values last and ties kept newest first, cutting the page after sorting', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findMany
      .mockResolvedValueOnce([
        { id: 'a', customFields: { 'f-num': 5 } },
        { id: 'b', customFields: {} },
        { id: 'c', customFields: { 'f-num': 2 } },
        { id: 'd', customFields: { 'f-num': 5 } },
      ])
      .mockResolvedValueOnce([row('c', { 'f-num': 2 }), row('a', { 'f-num': 5 })]);
    const page = await svc.list(owner, { ...q, sortField: 'f-num' } as never);
    expect(page.items.map((i) => i.id)).toEqual(['c', 'a']);
    expect(page.total).toBe(4);
    const pageRead = prisma.candidate.findMany.mock.calls[1]![0] as { where: { AND: [unknown, { id: { in: string[] } }] } };
    expect(pageRead.where.AND[1]).toEqual({ id: { in: ['c', 'a'] } });
  });

  it('sorts descending but still puts candidates with no value last', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findMany
      .mockResolvedValueOnce([
        { id: 'a', customFields: { 'f-num': 5 } },
        { id: 'b', customFields: {} },
        { id: 'c', customFields: { 'f-num': 9 } },
      ])
      .mockResolvedValueOnce([row('b'), row('c', { 'f-num': 9 })]);
    const page = await svc.list(owner, { page: 1, pageSize: 3, sortField: 'f-num', sortDir: 'desc' } as never);
    expect(page.items.map((i) => i.id)).toEqual(['c', 'a', 'b'].filter((id) => ['b', 'c'].includes(id)));
    const ids = (prisma.candidate.findMany.mock.calls[1]![0] as { where: { AND: [unknown, { id: { in: string[] } }] } }).where
      .AND[1].id.in;
    expect(ids).toEqual(['c', 'a', 'b']);
  });

  it('reads no page rows when the page is past the end', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findMany.mockResolvedValueOnce([{ id: 'a', customFields: {} }]);
    const page = await svc.list(owner, { page: 3, pageSize: 2, sortField: 'f-num' } as never);
    expect(page.items).toEqual([]);
    expect(prisma.candidate.findMany).toHaveBeenCalledTimes(1);
    expect(page.total).toBe(1);
  });

  it('refuses to sort more than 5000 matches and asks to narrow the search', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findMany.mockResolvedValueOnce(
      Array.from({ length: 5001 }, (_, i) => ({ id: `c${i}`, customFields: {} })),
    );
    await expect(svc.list(owner, { ...q, sortField: 'f-num' } as never)).rejects.toThrow('Narrow the search');
  });

  it('drops a sorted candidate whose row is gone when the page is read in full', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findMany
      .mockResolvedValueOnce([{ id: 'a', customFields: { 'f-num': 1 } }, { id: 'b', customFields: { 'f-num': 2 } }])
      .mockResolvedValueOnce([row('b', { 'f-num': 2 })]);
    const page = await svc.list(owner, { ...q, sortField: 'f-num' } as never);
    expect(page.items.map((i) => i.id)).toEqual(['b']);
  });
});

describe('CandidatesService.findOne and hidden custom fields', () => {
  it('answers 404 outside the scope', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findFirst.mockResolvedValue(null);
    await expect(svc.findOne(recruiter, 'c1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('removes the values of fields hidden from the role, and leaves everything to the Owner', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findFirst.mockResolvedValue(row('c1', { 'f-num': 5, 'f-text': 'Hindi' }));
    prisma.candidateField.findMany.mockResolvedValue([{ id: 'f-num' }]);
    const shown = await svc.findOne(recruiter, 'c1');
    expect(shown.customFields).toEqual({ 'f-text': 'Hindi' });
    expect(prisma.candidateField.findMany).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, hiddenFromRoles: { has: 'RECRUITER' } },
      select: { id: true },
    });
    prisma.candidateField.findMany.mockClear();
    const all = await svc.findOne(owner, 'c1');
    expect(all.customFields).toEqual({ 'f-num': 5, 'f-text': 'Hindi' });
    expect(prisma.candidateField.findMany).not.toHaveBeenCalled();
  });

  it('keeps every value when no field is hidden from the role', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findFirst.mockResolvedValue(row('c1', { 'f-num': 5 }));
    prisma.candidateField.findMany.mockResolvedValue([]);
    expect((await svc.findOne(recruiter, 'c1')).customFields).toEqual({ 'f-num': 5 });
  });
});
