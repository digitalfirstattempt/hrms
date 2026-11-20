import type { PrismaService } from '../prisma/prisma.service.js';
import { readFilters, recordSensitiveListRead } from './sensitive-read.js';

// T-2211 (D-22211): a list or export of many people's pay is one row with its count and filters.
describe('readFilters', () => {
  it('keeps the query keys that have a value, in name order', () => {
    expect(
      Object.entries(
        readFilters({
          q: 'Deepa',
          pageSize: 25,
          archived: false,
          role: undefined,
          page: 1,
        }),
      ),
    ).toEqual([
      ['archived', false],
      ['page', 1],
      ['pageSize', 25],
      ['q', 'Deepa'],
    ]);
  });

  it('drops nested values and nulls', () => {
    expect(readFilters({ month: '2026-10', ids: ['a'], at: null })).toEqual({
      month: '2026-10',
    });
  });
});

describe('recordSensitiveListRead', () => {
  it('writes one row with no subject, the count and the filters', async () => {
    const create = vi.fn().mockResolvedValue({});
    const db = { sensitiveRead: { create } } as unknown as Pick<
      PrismaService,
      'sensitiveRead'
    >;
    await recordSensitiveListRead(db, 'actor', 'STATUTORY_EXPORT', 12, {
      month: '2026-10',
      layout: 'SUMMARY',
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        kind: 'STATUTORY_EXPORT',
        actorId: 'actor',
        rowCount: 12,
        filters: { layout: 'SUMMARY', month: '2026-10' },
      },
    });
  });
});
