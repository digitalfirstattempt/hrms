import { WebhookRunner } from './webhook-runner.js';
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
