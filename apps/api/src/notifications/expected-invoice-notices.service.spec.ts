import { describe, expect, it, vi } from 'vitest';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ExpectedInvoiceNoticesService,
  expectedInvoiceMessage,
} from './expected-invoice-notices.service.js';

const NOW = new Date('2026-12-20T06:00:00Z');

function row(
  joiningDate: string,
  creditDays: number | null,
  approvalStatus = 'APPROVED',
  id = 'j1',
  replacementDays: number | null = null,
) {
  return {
    id,
    joiningDate: new Date(`${joiningDate}T00:00:00Z`),
    billingDays: 10,
    annualCtcPaise: null,
    submission: {
      candidate: { name: 'Deepa' },
      requirement: {
        feePaise: null,
        feePercentBp: null,
        replacementDays,
        approvalStatus,
        client: { id: 'c1', name: 'Acme', feePaise: 5_000_000, creditDays },
      },
    },
  };
}

function build(rows: unknown[]) {
  const createMany = vi.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    joining: { findMany: vi.fn().mockResolvedValue(rows) },
    notification: { createMany },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  const settings = {
    get: vi.fn().mockResolvedValue(30),
  } as unknown as AppSettingsService;
  /** No dated revision or agreement: each client keeps its fee and has no other terms (the e2e covers them). */
  const revisions = {
    applyInForce: vi.fn().mockResolvedValue(new Map()),
  } as unknown as FeeRevisionsService;
  return {
    service: new ExpectedInvoiceNoticesService(prisma, settings, revisions),
    prisma,
  };
}

describe('ExpectedInvoiceNoticesService', () => {
  it('tells nobody who does not bill', async () => {
    const { service, prisma } = build([row('2026-11-01', 30)]);
    const n = await service.raiseFor(
      { id: 'u', agencyId: 'a', role: 'RECRUITER' },
      NOW,
    );
    expect(n).toBe(0);
    expect(prisma.joining.findMany).not.toHaveBeenCalled();
  });

  it('asks only for billable, per-joining, unbilled placements in the caller scope', async () => {
    const { service, prisma } = build([]);
    await service.raiseFor({ id: 'u', agencyId: 'a', role: 'BOSS' }, NOW);
    const call = vi.mocked(prisma.joining.findMany).mock.calls[0]?.[0];
    expect(JSON.stringify(call?.where)).toContain('PER_JOINING');
    // The one billable rule: Joined, or a drop whose fee is owed (T-2523).
    expect(call?.where?.AND).toContain(BILLABLE_JOINING);
  });

  it('words the reminder with the amount and due day', () => {
    expect(
      expectedInvoiceMessage('Deepa', 'Acme', '2026-12-11', 5_000_000),
    ).toContain('Deepa at Acme (expected');
    expect(
      expectedInvoiceMessage('Deepa', 'Acme', '2026-12-11', null),
    ).not.toContain('expected ₹');
  });

  const BOSS = { id: 'u', agencyId: 'a', role: 'BOSS' as const };
  const written = (prisma: PrismaService) =>
    vi.mocked(prisma.notification.createMany).mock.calls.flatMap(
      (c) =>
        c[0]?.data as {
          documentKey: string;
          kind: string;
          clientId: string;
          message: string;
        }[],
    );

  // NOW 2026-12-20: joining 2026-11-01 + 10 billing days = 11-11, + 30 credit = 12-11 (due).
  it('writes a notice once the due day has come', async () => {
    const { service, prisma } = build([row('2026-11-01', 30)]);
    expect(await service.raiseFor(BOSS, NOW)).toBe(1);
    const [notice] = written(prisma);
    expect(notice?.kind).toBe('INVOICE_EXPECTED_DUE');
    // A delivery rule copies it only to this client's Manager (T-2168aa).
    expect(notice?.clientId).toBe('c1');
    expect(notice?.documentKey).toBe('expected-invoice:j1');
    expect(notice?.message).toContain('2026-12-11');
  });

  it('writes a notice on the due day itself', async () => {
    // 2026-11-10 + 10 + 30 = 2026-12-20 = NOW's India day.
    const { service, prisma } = build([row('2026-11-10', 30)]);
    await service.raiseFor(BOSS, NOW);
    expect(written(prisma)).toHaveLength(1);
  });

  it('writes nothing while the due day is still ahead', async () => {
    const { service, prisma } = build([row('2026-11-11', 30)]);
    expect(await service.raiseFor(BOSS, NOW)).toBe(0);
    expect(prisma.notification.createMany).not.toHaveBeenCalled();
  });

  // Joining 2026-11-01 plus 60 replacement days ends 2026-12-31; the due day is 2026-12-11 (T-2310, D-22310).
  it('holds the reminder while the replacement period is open', async () => {
    const { service, prisma } = build([
      row('2026-11-01', 30, 'APPROVED', 'j1', 60),
    ]);
    expect(await service.raiseFor(BOSS, NOW)).toBe(0);
    expect(prisma.notification.createMany).not.toHaveBeenCalled();
  });

  it('still holds it on the last day of the period', async () => {
    const { service, prisma } = build([
      row('2026-11-01', 30, 'APPROVED', 'j1', 60),
    ]);
    await service.raiseFor(BOSS, new Date('2026-12-31T06:00:00Z'));
    expect(written(prisma)).toHaveLength(0);
  });

  it('raises it the day after the period ends', async () => {
    const { service, prisma } = build([
      row('2026-11-01', 30, 'APPROVED', 'j1', 60),
    ]);
    await service.raiseFor(BOSS, new Date('2027-01-01T06:00:00Z'));
    const [notice] = written(prisma);
    expect(notice?.documentKey).toBe('expected-invoice:j1');
    expect(notice?.message).toContain('2026-12-11');
  });

  it('uses the default credit days when the client has none', async () => {
    const { service, prisma } = build([row('2026-11-01', null)]);
    await service.raiseFor(BOSS, NOW);
    expect(written(prisma)).toHaveLength(1);
  });

  it('keys each placement separately and dedupes through skipDuplicates', async () => {
    const { service, prisma } = build([
      row('2026-11-01', 30, 'APPROVED', 'j1'),
      row('2026-11-01', 30, 'APPROVED', 'j2'),
    ]);
    await service.raiseFor(BOSS, NOW);
    expect(written(prisma).map((n) => n.documentKey)).toEqual([
      'expected-invoice:j1',
      'expected-invoice:j2',
    ]);
    expect(
      vi.mocked(prisma.notification.createMany).mock.calls[0]?.[0],
    ).toMatchObject({ skipDuplicates: true });
  });

  it('leaves an unapproved JD commercial out of the stated amount', async () => {
    const r = row('2026-11-01', 30, 'PENDING');
    (r.submission.requirement as { feePaise: number | null }).feePaise =
      9_000_000;
    const { service, prisma } = build([r]);
    await service.raiseFor(BOSS, NOW);
    const [notice] = written(prisma);
    expect(notice?.message).toContain('₹50,000');
    expect(notice?.message).not.toContain('₹90,000');
  });
});
