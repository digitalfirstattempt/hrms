import { describe, expect, it, vi } from 'vitest';
import { runPeople, runResponse } from './data-migration-run.js';

describe('runPeople', () => {
  it('returns an empty map and runs no query for no run ids', async () => {
    const db = { $queryRaw: vi.fn() };
    const out = await runPeople(db as never, []);
    expect(out.size).toBe(0);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('maps each run id to its distinct names and leaves out a run with none', async () => {
    const db = {
      $queryRaw: vi
        .fn()
        .mockResolvedValue([{ id: 'r1', people: ['Asha', 'Deepa'] }]),
    };
    const out = await runPeople(db as never, ['r1', 'r2']);
    expect(out.get('r1')).toEqual(['Asha', 'Deepa']);
    expect(out.has('r2')).toBe(false);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
  });
});

describe('runResponse', () => {
  const base = {
    id: 'r1',
    entity: 'CLIENT' as const,
    fileName: 'x.csv',
    sourceRows: 10,
    createdRows: 6,
    updatedRows: 0,
    skippedRows: 3,
    failedRows: 1,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    outcomesPurgedAt: null,
    createdBy: { name: 'Deepa' },
    undoneAt: null,
    undoneReason: null,
    undoneRows: null,
    undoneBy: null,
  };

  it.each([
    ['the counts add up to the source rows', {}, false],
    ['one row is missing', { failedRows: 0 }, true],
    ['one row too many is counted', { failedRows: 2 }, true],
    [
      'updated rows count towards the total',
      { createdRows: 5, updatedRows: 1 },
      false,
    ],
    [
      'a run that saved nothing yet',
      { createdRows: 0, skippedRows: 0, failedRows: 0 },
      true,
    ],
    [
      'an empty file',
      { sourceRows: 0, createdRows: 0, skippedRows: 0, failedRows: 0 },
      false,
    ],
  ])('incomplete when counts differ: %s', (_n, over, incomplete) => {
    expect(runResponse({ ...base, ...over }).incomplete).toBe(incomplete);
  });

  it('maps missing undo and purge fields to null and people to an empty list', () => {
    const out = runResponse(base);
    expect(out).toMatchObject({
      undoneAt: null,
      undoneBy: null,
      undoneReason: null,
      undoneRows: null,
      detailsPurgedAt: null,
      people: [],
      byName: 'Deepa',
      created: 6,
      updated: 0,
      skipped: 3,
      failed: 1,
      createdAt: '2026-12-01T10:00:00.000Z',
    });
  });

  it('formats undo and purge dates and copies the people list', () => {
    const people = ['Deepa'];
    const out = runResponse(
      {
        ...base,
        undoneAt: new Date('2026-12-02T00:00:00Z'),
        undoneBy: { name: 'Asha' },
        undoneReason: 'Wrong file',
        undoneRows: 6,
        outcomesPurgedAt: new Date('2026-12-03T00:00:00Z'),
      },
      people,
    );
    expect(out).toMatchObject({
      undoneAt: '2026-12-02T00:00:00.000Z',
      undoneBy: 'Asha',
      undoneReason: 'Wrong file',
      undoneRows: 6,
      detailsPurgedAt: '2026-12-03T00:00:00.000Z',
    });
    out.people.push('Other');
    expect(people).toEqual(['Deepa']);
  });
});
