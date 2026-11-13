import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { RequirementCoversService } from './requirement-covers.service.js';

/** How often the job looks for covers to start or end. */
export const COVER_TICK_MS = 10 * 60_000;

/**
 * Starts and ends temporary requirement covers (T-1644). `start()` is called from `main.ts` only, so no test app
 * moves assignments by itself; a second API instance finds nothing left to do (each step is a guarded update).
 */
@Injectable()
export class RequirementCoverRunner implements OnModuleDestroy {
  private readonly logger = new Logger(RequirementCoverRunner.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly covers: RequirementCoversService) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), COVER_TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick(): Promise<void> {
    try {
      await this.covers.processDue();
    } catch (error) {
      this.logger.error(
        `Requirement cover tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }
}
