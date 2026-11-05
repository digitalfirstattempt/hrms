import { describe, expect, it, vi } from 'vitest';
import { STAGES } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  averageDays,
  PLACED_STAGE,
  SHORTLISTED_STAGES,
  successPercent,
  VendorPerformanceService,
} from './vendor-performance.service.js';

describe('successPercent', () => {
  it('is placed over supplied with one decimal, and null when nothing was supplied', () => {
    expect(successPercent(1, 7)).toBe(14.3);
    expect(successPercent(3, 3)).toBe(100);
    expect(successPercent(0, 5)).toBe(0);
    expect(successPercent(0, 0)).toBeNull();
  });
});

describe('averageDays', () => {
  it('turns seconds into days with one decimal and keeps null', () => {
    expect(averageDays(3.5 * 86_400)).toBe(3.5);
    expect(averageDays(0)).toBe(0);
    expect(averageDays(null)).toBeNull();
  });
});

describe('stage definitions', () => {
  it('shortlisted is Interview scheduled and later, placed is Joined, both in the pipeline', () => {
    expect(SHORTLISTED_STAGES).toEqual([
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_COMPLETED',
      'SELECTED',
      'JOINED',
    ]);
    expect(SHORTLISTED_STAGES).toContain(PLACED_STAGE);
    for (const stage of SHORTLISTED_STAGES) expect(STAGES).toContain(stage);
  });
});

describe('VendorPerformanceService.list', () => {
  it('aggregates performance rows and totals for callers', async () => {
    const caller = { id: 'user-1', role: 'BOSS' as const };
    const query = { page: 1, pageSize: 25, sort: 'name' as const };

    const mockRows = [
      {
        id: 'vendor-1',
        supplied: 10,
        submitted: 8,
        shortlisted: 4,
        placed: 2,
        seconds: 86400,
      },
      {
        id: 'vendor-2',
        supplied: 0,
        submitted: 0,
        shortlisted: 0,
        placed: 0,
        seconds: null,
      },
    ];

    const mockTotals = {
      vendors: 2,
      supplied: 10,
      submitted: 8,
      shortlisted: 4,
      placed: 2,
      seconds: 86400,
    };

    const mockVendors = [
      {
        id: 'vendor-1',
        code: 1,
        name: 'Alpha Agency',
        status: 'ACTIVE' as const,
        owner: { id: 'owner-1', name: 'Boss' },
      },
      // vendor-2 omitted from findMany to test unmatched filter branch
    ];

    const db = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce(mockRows)
        .mockResolvedValueOnce([mockTotals]),
      vendor: {
        findMany: vi.fn().mockResolvedValue(mockVendors),
      },
    };

    const prisma = {
      $transaction: vi.fn((cb: (tx: typeof db) => unknown) => cb(db)),
    };

    const service = new VendorPerformanceService(
      prisma as unknown as PrismaService,
    );
    const result = await service.list(caller, query);

    expect(result.total).toBe(2);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual({
      id: 'vendor-1',
      code: 1,
      name: 'Alpha Agency',
      status: 'ACTIVE',
      owner: { id: 'owner-1', name: 'Boss' },
      supplied: 10,
      submitted: 8,
      shortlisted: 4,
      placed: 2,
      successPercent: 20,
      averageDaysToSubmit: 1,
    });
    expect(result.totals).toEqual({
      supplied: 10,
      submitted: 8,
      shortlisted: 4,
      placed: 2,
      successPercent: 20,
      averageDaysToSubmit: 1,
    });
  });

  it('handles supply window date bounds in query', async () => {
    const caller = { id: 'user-2', role: 'MANAGER' as const };
    const query = {
      page: 2,
      pageSize: 10,
      sort: '-placed' as const,
      from: '2026-01-01',
      to: '2026-01-31',
    };

    const db = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            vendors: 0,
            supplied: 0,
            submitted: 0,
            shortlisted: 0,
            placed: 0,
            seconds: null,
          },
        ]),
      vendor: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const prisma = {
      $transaction: vi.fn((cb: (tx: typeof db) => unknown) => cb(db)),
    };

    const service = new VendorPerformanceService(
      prisma as unknown as PrismaService,
    );
    const result = await service.list(caller, query);

    expect(result.total).toBe(0);
    expect(result.items).toEqual([]);
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(10);
  });
});
