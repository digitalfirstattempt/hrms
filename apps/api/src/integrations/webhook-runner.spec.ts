import { Logger } from '@nestjs/common';
import { WEBHOOK_TICK_MS, WebhookRunner } from './webhook-runner.js';
import type { WebhookDeliveryService } from './webhook-delivery.service.js';

describe('WebhookRunner', () => {
  it('waits for the tick in progress when the app stops, and starts no overlapping tick', async () => {
    let finish: () => void = () => undefined;
    let calls = 0;
    const deliveries = {
      runDue: () => {
        calls += 1;
        return new Promise<number>((resolve) => {
          finish = () => resolve(0);
        });
      },
    } as unknown as WebhookDeliveryService;
    const runner = new WebhookRunner(deliveries);
    const tick = (runner as unknown as { tick(): Promise<void> }).tick.bind(
      runner,
    );

    void tick();
    void tick();
    expect(calls).toBe(1);

    let stopped = false;
    const stopping = runner.onModuleDestroy().then(() => {
      stopped = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(stopped).toBe(false);
    finish();
    await stopping;
    expect(stopped).toBe(true);
  });
});

type Tick = { tick(): Promise<void> };
const tickOf = (runner: WebhookRunner) =>
  (runner as unknown as Tick).tick.bind(runner);

describe('WebhookRunner timer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('starts one unref-ed interval of 15 seconds and ignores a second start', () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const runDue = vi.fn().mockResolvedValue(0);
    const runner = new WebhookRunner({
      runDue,
    } as unknown as WebhookDeliveryService);
    runner.start();
    runner.start();
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy).toHaveBeenCalledWith(
      expect.any(Function),
      WEBHOOK_TICK_MS,
    );
    expect(WEBHOOK_TICK_MS).toBe(15_000);
    const timer = setIntervalSpy.mock.results[0]?.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(false);
    vi.advanceTimersByTime(WEBHOOK_TICK_MS);
    expect(runDue).toHaveBeenCalledTimes(1);
    return runner.onModuleDestroy();
  });

  it('returns at once on stop when nothing ever ran', async () => {
    const runDue = vi.fn();
    const runner = new WebhookRunner({
      runDue,
    } as unknown as WebhookDeliveryService);
    await expect(runner.onModuleDestroy()).resolves.toBeUndefined();
    expect(runDue).not.toHaveBeenCalled();
  });

  it('clears the timer on stop so it can start again', async () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(globalThis, 'clearInterval');
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const runner = new WebhookRunner({
      runDue: vi.fn().mockResolvedValue(0),
    } as unknown as WebhookDeliveryService);
    runner.start();
    const timer = setIntervalSpy.mock.results[0]?.value;
    await runner.onModuleDestroy();
    expect(clearSpy).toHaveBeenCalledWith(timer);
    runner.start();
    expect(setIntervalSpy).toHaveBeenCalledTimes(2);
    await runner.onModuleDestroy();
  });

  it('stops waiting for a hung tick after 12 seconds', async () => {
    vi.useFakeTimers();
    const runDue = vi.fn(() => new Promise<number>(() => undefined));
    const runner = new WebhookRunner({
      runDue,
    } as unknown as WebhookDeliveryService);
    void tickOf(runner)();
    let stopped = false;
    const stopping = runner.onModuleDestroy().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(11_999);
    expect(stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;
    expect(stopped).toBe(true);
  });

  it('starts a new runDue once the previous tick has finished', async () => {
    const runDue = vi.fn().mockResolvedValue(0);
    const runner = new WebhookRunner({
      runDue,
    } as unknown as WebhookDeliveryService);
    const tick = tickOf(runner);
    await tick();
    await tick();
    expect(runDue).toHaveBeenCalledTimes(2);
  });

  it('logs a failing tick by error name and tries again on the next one', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const runDue = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('private detail'))
      .mockResolvedValue(0);
    const runner = new WebhookRunner({
      runDue,
    } as unknown as WebhookDeliveryService);
    const tick = tickOf(runner);
    await expect(tick()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('Webhook tick failed: TypeError');
    await tick();
    expect(runDue).toHaveBeenCalledTimes(2);
  });

  it('names a non-Error tick failure as unknown', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const runner = new WebhookRunner({
      runDue: vi.fn().mockRejectedValue('boom'),
    } as unknown as WebhookDeliveryService);
    await tickOf(runner)();
    expect(error).toHaveBeenCalledWith('Webhook tick failed: unknown error');
  });
});

describe('WebhookRunner stop edges', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a tick that ends early returns the stop before 12 seconds and clears the wait timer', async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const runDue = vi.fn(
      () =>
        new Promise<number>((resolve) => setTimeout(() => resolve(0), 3000)),
    );
    const runner = new WebhookRunner({
      runDue,
    } as unknown as WebhookDeliveryService);
    void tickOf(runner)();
    let stopped = false;
    const stopping = runner.onModuleDestroy().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(2999);
    expect(stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;
    expect(stopped).toBe(true);
    expect(clearTimeoutSpy).toHaveBeenCalled();
    // The 12 second wait timer is gone: nothing is left scheduled.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a stop after the tick finished returns at once and sets no wait timer', async () => {
    vi.useFakeTimers();
    const runner = new WebhookRunner({
      runDue: vi.fn().mockResolvedValue(0),
    } as unknown as WebhookDeliveryService);
    await tickOf(runner)();
    await runner.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a tick called twice while one is running returns the same promise and runs runDue once', async () => {
    const runDue = vi.fn(() => new Promise<number>(() => undefined));
    const runner = new WebhookRunner({
      runDue,
    } as unknown as WebhookDeliveryService);
    const first = tickOf(runner)();
    const second = tickOf(runner)();
    expect(second).toBe(first);
    expect(runDue).toHaveBeenCalledTimes(1);
  });

  it('no runDue call happens after a stop clears the interval', async () => {
    vi.useFakeTimers();
    const runDue = vi.fn().mockResolvedValue(0);
    const runner = new WebhookRunner({
      runDue,
    } as unknown as WebhookDeliveryService);
    runner.start();
    await runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runDue).not.toHaveBeenCalled();
  });
});
