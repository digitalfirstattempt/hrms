import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { indiaDay } from '../common/date-only.js';
import { FeeRevisionsService } from './fee-revisions.service.js';

/** How often the job looks for revisions whose day came; a client already synced is untouched. */
export const FEE_REVISION_SYNC_TICK_MS = 60 * 60_000;

/**
 * Runs `FeeRevisionsService.syncDue()` every hour (a window pass, plus one full pass a day) (T-1041, D-893), so a revision effective today reaches the `clients` row
 * on the first tick of its day (India). `start()` is called from `main.ts` only; the job is idempotent, so a second instance
 * writes nothing new. A failed tick is logged and the next one tries again.
 */
@Injectable()
export class FeeRevisionSyncRunner implements OnModuleDestroy {
  private readonly logger = new Logger(FeeRevisionSyncRunner.name);
  private timer: NodeJS.Timeout | undefined;
  /** A slow tick is not overlapped by the next one. */
  private running = false;
  private lastFullDay: string | undefined;

  constructor(private readonly revisions: FeeRevisionsService) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), FEE_REVISION_SYNC_TICK_MS);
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
      // The catch-up window every tick; one full pass on the first tick of each India day (and at start).
      const now = new Date();
      const day = indiaDay(now);
      const full = this.lastFullDay !== day;
      await this.revisions.syncDue(now, { full });
      this.lastFullDay = day;
    } catch (error) {
      this.logger.error(
        `Fee revision sync tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    } finally {
      this.running = false;
    }
  }
}
