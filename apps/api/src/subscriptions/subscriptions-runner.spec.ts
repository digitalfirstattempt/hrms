import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { PlatformInvoiceNoticesService } from '../platform-billing/platform-invoice-notices.service.js';
import type { SubscriptionNoticesService } from './subscription-notices.service.js';
import {
  SUBSCRIPTIONS_TICK_MS,
  SubscriptionsRunner,
} from './subscriptions-runner.js';
import type { SubscriptionsService } from './subscriptions.service.js';

function make() {
  const order: string[] = [];
  const processDue = vi.fn(async () => {
    order.push('processDue');
    return { expired: 0, renewed: 0, ended: 0 };
  });
  const sendDue = vi.fn(async () => {
    order.push('sendDue');
    return { sent: 0 };
  });
  const overdueDue = vi.fn(async () => {
    order.push('overdueDue');
  });
  const runner = new SubscriptionsRunner(
    { processDue } as unknown as SubscriptionsService,
    { sendDue } as unknown as SubscriptionNoticesService,
    { overdueDue } as unknown as PlatformInvoiceNoticesService,
  );
  return { runner, processDue, sendDue, overdueDue, order };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('SubscriptionsRunner', () => {
  it('ticks every hour', () => {
    expect(SUBSCRIPTIONS_TICK_MS).toBe(3_600_000);
  });

  it('runs a tick at once and then every hour', async () => {
    const { runner, processDue } = make();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(processDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SUBSCRIPTIONS_TICK_MS - 1);
    expect(processDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(processDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('unrefs its timer so it never keeps the process alive', () => {
    const unref = vi.fn();
    const spy = vi
      .spyOn(globalThis, 'setInterval')
      .mockReturnValue({ unref } as unknown as NodeJS.Timeout);
    const { runner } = make();
    runner.start();
    expect(spy).toHaveBeenCalledWith(
      expect.any(Function),
      SUBSCRIPTIONS_TICK_MS,
    );
    expect(unref).toHaveBeenCalledTimes(1);
  });

  it('starts only once', async () => {
    const { runner, processDue } = make();
    runner.start();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(processDue).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    runner.onModuleDestroy();
  });

  it('runs the expiry job, the expiry notices and the overdue notices in order', async () => {
    const { runner, order, processDue, sendDue, overdueDue } = make();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['processDue', 'sendDue', 'overdueDue']);
    expect(processDue).toHaveBeenCalledWith();
    expect(sendDue).toHaveBeenCalledTimes(1);
    expect(overdueDue).toHaveBeenCalledTimes(1);
    runner.onModuleDestroy();
  });

  it('logs the error name when a step fails and keeps ticking', async () => {
    const { runner, processDue } = make();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const boom = new Error('db down');
    boom.name = 'PrismaClientKnownRequestError';
    processDue.mockRejectedValueOnce(boom);
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toHaveBeenCalledWith(
      'Subscription tick failed: PrismaClientKnownRequestError',
    );
    await vi.advanceTimersByTimeAsync(SUBSCRIPTIONS_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('logs "unknown error" for a thrown value that is not an Error', async () => {
    const { runner, processDue } = make();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    processDue.mockRejectedValueOnce('nope');
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toHaveBeenCalledWith(
      'Subscription tick failed: unknown error',
    );
    runner.onModuleDestroy();
  });

  it('logs when the overdue notices fail after the others ran', async () => {
    const { runner, overdueDue, sendDue } = make();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    overdueDue.mockRejectedValueOnce(new TypeError('x'));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sendDue).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith('Subscription tick failed: TypeError');
    runner.onModuleDestroy();
  });

  it('stops ticking on destroy and can start again', async () => {
    const { runner, processDue } = make();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    runner.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(SUBSCRIPTIONS_TICK_MS * 2);
    expect(processDue).toHaveBeenCalledTimes(1);
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(processDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('destroys safely when it never started', () => {
    const { runner } = make();
    expect(() => runner.onModuleDestroy()).not.toThrow();
  });
});
