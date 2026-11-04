import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { WebhookDeliveryService } from './webhook-delivery.service.js';

/** How often the runner looks for due deliveries. */
export const WEBHOOK_TICK_MS = 15_000;

/**
 * Sends due webhook deliveries every 15 seconds (T-872, D-305). `start()` is called from `main.ts` only, so a test app
 * never sends by itself; one in-process timer, one API instance, like the other runners. A tick that is still running
 * when the next is due makes that one skip; a failed tick is logged and the next one tries again.
 */
@Injectable()
export class WebhookRunner implements OnModuleDestroy {
  private readonly logger = new Logger(WebhookRunner.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(private readonly deliveries: WebhookDeliveryService) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), WEBHOOK_TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.deliveries.runDue();
    } catch (error) {
      this.logger.error(
        `Webhook tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    } finally {
      this.running = false;
    }
  }
}
