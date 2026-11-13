import { vi } from 'vitest';
import type { PlatformInvoiceNoticesService } from '../platform-billing/platform-invoice-notices.service.js';
import type { SubscriptionNoticesService } from './subscription-notices.service.js';
import type { SubscriptionsService } from './subscriptions.service.js';
import {
  SUBSCRIPTIONS_TICK_MS,
  SubscriptionsRunner,
} from './subscriptions-runner.js';

function setup() {
  const subscriptions = { processDue: vi.fn().mockResolvedValue({}) };
  const notices = { sendDue: vi.fn().mockResolvedValue({ sent: 0 }) };
  const invoiceNotices = { overdueDue: vi.fn().mockResolvedValue({ told: 0 }) };
  const runner = new SubscriptionsRunner(
    subscriptions as unknown as SubscriptionsService,
    notices as unknown as SubscriptionNoticesService,
    invoiceNotices as unknown as PlatformInvoiceNoticesService,
  );
  return { subscriptions, notices, invoiceNotices, runner };
}

describe('SubscriptionsRunner', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs the three steps in order at start and again every hour, and starts only once', async () => {
    const { subscriptions, notices, invoiceNotices, runner } = setup();
    const order: string[] = [];
    subscriptions.processDue.mockImplementation(
      async () => void order.push('due'),
    );
    notices.sendDue.mockImplementation(async () => void order.push('notices'));
    invoiceNotices.overdueDue.mockImplementation(
      async () => void order.push('overdue'),
    );
    runner.start();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['due', 'notices', 'overdue']);
    await vi.advanceTimersByTimeAsync(SUBSCRIPTIONS_TICK_MS);
    expect(subscriptions.processDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(SUBSCRIPTIONS_TICK_MS * 2);
    expect(subscriptions.processDue).toHaveBeenCalledTimes(2);
  });

  it('logs a failed tick and does not run the later steps, then tries again next hour', async () => {
    const { subscriptions, notices, runner } = setup();
    subscriptions.processDue.mockRejectedValueOnce(new TypeError('db down'));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(notices.sendDue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SUBSCRIPTIONS_TICK_MS);
    expect(notices.sendDue).toHaveBeenCalledTimes(1);
    runner.onModuleDestroy();
  });

  it('is safe to stop before it started', () => {
    const { runner } = setup();
    expect(() => runner.onModuleDestroy()).not.toThrow();
  });
});
