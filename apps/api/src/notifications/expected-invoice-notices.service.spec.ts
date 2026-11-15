import { describe, expect, it, vi } from 'vitest';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ExpectedInvoiceNoticesService,
  expectedInvoiceMessage,
} from './expected-invoice-notices.service.js';

const NOW = new Date('2026-12-20T06:00:00Z');

function row(joiningDate: string, creditDays: number | null) {
  return {
    id: 'j1',
    joiningDate: new Date(`${joiningDate}T00:00:00Z`),
    billingDays: 10,
    annualCtcPaise: null,
    submission: {
      candidate: { name: 'Deepa' },
      requirement: {
        feePaise: null,
        feePercentBp: null,
        replacementDays: null,
        client: { name: 'Acme', feePaise: 5_000_000, creditDays },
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
  } as unknown as PrismaService;
  const settings = {
    get: vi.fn().mockResolvedValue(30),
  } as unknown as AppSettingsService;
  return {
    service: new ExpectedInvoiceNoticesService(prisma, settings),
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

  it('asks only for Joined, per-joining, unbilled placements in the caller scope', async () => {
    const { service, prisma } = build([]);
    await service.raiseFor({ id: 'u', agencyId: 'a', role: 'BOSS' }, NOW);
    const call = vi.mocked(prisma.joining.findMany).mock.calls[0]?.[0];
    expect(JSON.stringify(call?.where)).toContain('PER_JOINING');
    expect(JSON.stringify(call?.where)).toContain('JOINED');
  });

  it('words the reminder with the amount and due day', () => {
    expect(
      expectedInvoiceMessage('Deepa', 'Acme', '2026-12-11', 5_000_000),
    ).toContain('Deepa at Acme (expected');
    expect(
      expectedInvoiceMessage('Deepa', 'Acme', '2026-12-11', null),
    ).not.toContain('expected ₹');
  });
});
