import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PrivacyRequestsService } from './privacy-requests.service.js';

/**
 * The privacy review list with a candidate aged past the window (T-2413): the app cannot age a candidate, so QA never
 * saw a non-empty list. A pinned clock and a mocked Prisma stand in for the 730 days.
 */

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CANDIDATE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const OWNER = {
  agencyId: AGENCY,
  id: ME,
  role: 'BOSS' as const,
  reportsToId: null,
};
// 19:00 UTC: already the next day in India, so the cutoff is an instant, not an India day.
const NOW = new Date('2026-11-28T19:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function setup(days: number, rows: object[], total: number) {
  const findMany = vi.fn().mockReturnValue('findMany');
  const count = vi.fn().mockReturnValue('count');
  const $transaction = vi.fn().mockResolvedValue([rows, total]);
  const get = vi.fn().mockResolvedValue(days);
  const service = new PrivacyRequestsService(
    {
      candidate: { findMany, count },
      $transaction,
    } as unknown as PrismaService,
    { get } as unknown as AppSettingsService,
    {} as unknown as FileStorageService,
  );
  return { findMany, count, $transaction, get, service };
}

describe('PrivacyRequestsService.reviewList (T-2413)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists a candidate untouched for longer than the review window', async () => {
    const lastChanged = new Date(NOW.getTime() - 800 * DAY);
    const { findMany, count, $transaction, get, service } = setup(
      730,
      [
        {
          id: CANDIDATE,
          code: 7,
          name: 'Deepa',
          updatedAt: lastChanged,
          owner: { id: ME, name: 'Deepa' },
        },
      ],
      1,
    );
    await expect(
      service.reviewList(OWNER, { page: 1, pageSize: 25 }),
    ).resolves.toEqual({
      items: [
        {
          id: CANDIDATE,
          code: 'CAND-0007',
          name: 'Deepa',
          owner: { id: ME, name: 'Deepa' },
          lastChangedAt: lastChanged.toISOString(),
        },
      ],
      total: 1,
      page: 1,
      pageSize: 25,
      days: 730,
    });
    expect(get).toHaveBeenCalledWith('privacy.candidateRetentionDays', AGENCY);
    expect($transaction).toHaveBeenCalledWith(['findMany', 'count']);

    const cutoff = new Date(NOW.getTime() - 730 * DAY);
    const args = findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({
      agencyId: AGENCY,
      archivedAt: null,
      erasedAt: null,
      updatedAt: { lt: cutoff },
      noteLog: { none: { createdAt: { gte: cutoff } } },
      contacts: { none: { createdAt: { gte: cutoff } } },
      submissions: { none: { updatedAt: { gte: cutoff } } },
      consentEvents: { none: { createdAt: { gte: cutoff } } },
    });
    // Oldest first, paged on the server, and the count uses the same where.
    expect(args.orderBy).toEqual([{ updatedAt: 'asc' }, { id: 'asc' }]);
    expect(args.skip).toBe(0);
    expect(args.take).toBe(25);
    expect(count).toHaveBeenCalledWith({ where: args.where });
  });

  it('moves the cutoff with the setting (the minimum, 90 days)', async () => {
    const { findMany, service } = setup(90, [], 0);
    await expect(
      service.reviewList(OWNER, { page: 1, pageSize: 25 }),
    ).resolves.toMatchObject({ items: [], total: 0, days: 90 });
    expect(findMany.mock.calls[0]?.[0].where.updatedAt).toEqual({
      lt: new Date(NOW.getTime() - 90 * DAY),
    });
  });

  it('pages past the first page with skip', async () => {
    const { findMany, service } = setup(730, [], 1);
    await expect(
      service.reviewList(OWNER, { page: 2, pageSize: 25 }),
    ).resolves.toMatchObject({ items: [], total: 1, page: 2 });
    expect(findMany.mock.calls[0]?.[0].skip).toBe(25);
  });
});
