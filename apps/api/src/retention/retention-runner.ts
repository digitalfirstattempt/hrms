import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { RetentionService } from './retention.service.js';

/** How often the job looks for expired rows. */
export const RETENTION_TICK_MS = 60 * 60_000;

/**
 * Runs `RetentionService.purge('AUTO')` every hour (T-869, D-208), replacing the purge that rode on a sign-in (T-867).
 * `start()` is called from `main.ts` only, so no test app deletes by itself; like the scheduled-report runner it assumes one
 * API instance, and a second one would only find nothing left to delete. A failed tick is logged and the next one tries again.
 */
@Injectable()
export class RetentionRunner implements OnModuleDestroy {
  private readonly logger = new Logger(RetentionRunner.name);
  private timer: NodeJS.Timeout | undefined;
  /** A slow tick is not overlapped by the next one. */
  private running = false;

  constructor(private readonly retention: RetentionService) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), RETENTION_TICK_MS);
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
      await this.retention.purge('AUTO');
    } catch (error) {
      this.logger.error(
        `Retention tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    } finally {
      this.running = false;
    }
  }
}
