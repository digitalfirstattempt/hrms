import { describe, expect, it, vi } from 'vitest';
import { MAIL_NOT_SET_UP, MAIL_SEND_FAILED } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ScheduledReportsService } from './scheduled-reports.service.js';

const NOW = new Date('2026-11-25T06:00:00Z');
const owner = {
  id: 'u1',
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: 'agency-1',
};

const row = (
  id: string,
  run: { status: string; error: string | null } | null,
) => ({
  id,
  kind: 'RECRUITER',
  builderReport: null,
  statusFilter: null,
  frequency: 'WEEKLY',
  weekday: 1,
  dayOfMonth: null,
  sendMinute: 540,
  paused: false,
  createdAt: NOW,
  owner: { id: 'u1', name: 'Deepa' },
  recipients: [],
  runs: run
    ? [
        {
          dueAt: new Date('2026-11-23T03:30:00Z'),
          rowCount: null,
          recipientCount: null,
          ...run,
        },
      ]
    : [],
});

function setup(rows: unknown[]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const count = vi.fn().mockResolvedValue(rows.length);
  const prisma = {
    scheduledReport: { findMany, count },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  } as unknown as PrismaService;
  return { service: new ScheduledReportsService(prisma), findMany };
}

describe('ScheduledReportsService.list last run error (T-2398a, D-22398aa)', () => {
  it('masks an old raw relay reason, keeps known sentences, null and no run', async () => {
    const { service, findMany } = setup([
      row('s1', {
        status: 'FAILED',
        error: 'connect ECONNREFUSED smtp.example.com:587',
      }),
      row('s2', { status: 'FAILED', error: MAIL_NOT_SET_UP }),
      row('s3', { status: 'SENT', error: null }),
      row('s4', null),
    ]);
    const page = await service.list(owner, { page: 1, pageSize: 20 }, NOW);
    expect(
      page.items.map((i) => (i.lastRun ? i.lastRun.error : 'no run')),
    ).toEqual([MAIL_SEND_FAILED, MAIL_NOT_SET_UP, null, 'no run']);
    expect(page.items[2]?.lastRun).toMatchObject({
      status: 'SENT',
      error: null,
    });
    expect(page.items[3]?.lastRun).toBeNull();
    expect(JSON.stringify(page)).not.toMatch(
      /smtp\.example\.com|587|ECONNREFUSED/,
    );
    // The Owner's list stays bound to the agency and hides archived schedules.
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { AND: [{ agencyId: 'agency-1' }, { archivedAt: null }] },
    });
  });
});
