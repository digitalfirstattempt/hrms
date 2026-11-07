import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service.js';

/** How often the job looks for trials and periods that have ended. */
export const SUBSCRIPTIONS_TICK_MS = 60 * 60_000;

/**
 * Runs `SubscriptionsService.processDue` every hour (T-823, D-680): ends trials, renews paid periods, stops cancelled
 * ones. `start()` is called from `main.ts` only, so no test app changes a subscription by itself; like the retention
 * job it assumes one API instance (a second one would find the rows already settled: each is re-checked under its lock).
 */
@Injectable()
export class SubscriptionsRunner implements OnModuleDestroy {
  private readonly logger = new Logger(SubscriptionsRunner.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly subscriptions: SubscriptionsService) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), SUBSCRIPTIONS_TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick(): Promise<void> {
    try {
      await this.subscriptions.processDue();
    } catch (error) {
      this.logger.error(
        `Subscription tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }
}
