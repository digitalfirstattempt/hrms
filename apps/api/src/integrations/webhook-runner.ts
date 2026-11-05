import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { WebhookDeliveryService } from './webhook-delivery.service.js';

/** How often the runner looks for due deliveries. */
export const WEBHOOK_TICK_MS = 15_000;
/** How long a stop waits for the tick in progress; a try ends within 10 seconds (the transport deadline). */
const SHUTDOWN_WAIT_MS = 12_000;

/**
 * Sends due webhook deliveries every 15 seconds (T-872, D-305). `start()` is called from `main.ts` only, so a test app
 * never sends by itself; one in-process timer, one API instance, like the other runners. A tick that is still running
 * when the next is due makes that one skip; a failed tick is logged and the next one tries again.
 */
@Injectable()
export class WebhookRunner implements OnModuleDestroy {
  private readonly logger = new Logger(WebhookRunner.name);
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<void> | undefined;

  constructor(private readonly deliveries: WebhookDeliveryService) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), WEBHOOK_TICK_MS);
    this.timer.unref();
  }

  /** Stops the timer, then waits (at most `SHUTDOWN_WAIT_MS`) for the tick in progress, so a stop does not cut a try mid-send. */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    const inflight = this.inflight;
    if (!inflight) return;
    let wait: NodeJS.Timeout | undefined;
    await Promise.race([
      inflight,
      new Promise<void>((resolve) => {
        wait = setTimeout(resolve, SHUTDOWN_WAIT_MS);
      }),
    ]);
    clearTimeout(wait);
  }

  private tick(): Promise<void> {
    if (this.inflight) return this.inflight;
    this.inflight = this.deliveries
      .runDue()
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error(
          `Webhook tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      })
      .finally(() => {
        this.inflight = undefined;
      });
    return this.inflight;
  }
}
