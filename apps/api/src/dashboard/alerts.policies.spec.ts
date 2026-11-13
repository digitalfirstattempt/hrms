import { vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import { dashboardAlerts } from './alerts.js';

const CTX = {
  now: new Date('2026-10-14T20:00:00Z'),
  today: '2026-10-15',
  contractAlertDays: 7,
  fundingPayoutDay: 18,
  fundingAlertDays: 5,
};

describe('policies to read alert', () => {
  it('counts a recruiter with no unread policy row as zero and still shows the alert', async () => {
    const db = {
      interview: { count: vi.fn().mockResolvedValue(0) },
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    const alerts = await dashboardAlerts(
      db as unknown as Prisma.TransactionClient,
      { agencyId: '00000000-0000-4000-8000-000000000001', id: 'u1', reportsToId: null, role: 'RECRUITER' },
      CTX,
    );
    expect(alerts.find((a) => a.kind === 'POLICIES_TO_READ')).toMatchObject({ count: 0 });
  });

  it('counts only live policies whose current version this person has not acknowledged', async () => {
    const db = {
      interview: { count: vi.fn().mockResolvedValue(0) },
      $queryRaw: vi.fn().mockResolvedValue([{ total: 2 }]),
    };
    const alerts = await dashboardAlerts(
      db as unknown as Prisma.TransactionClient,
      { agencyId: '00000000-0000-4000-8000-000000000001', id: 'u1', reportsToId: null, role: 'RECRUITER' },
      CTX,
    );
    expect(alerts.find((a) => a.kind === 'POLICIES_TO_READ')?.count).toBe(2);
    const text = (db.$queryRaw.mock.calls[0]![0] as string[]).join('?');
    expect(text).toContain('"archivedAt" IS NULL');
    expect(text).toContain('a."version" = p."version"');
  });
});
