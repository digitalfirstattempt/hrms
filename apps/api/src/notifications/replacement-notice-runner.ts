import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ReplacementNoticesService } from './replacement-notices.service.js';

/** How often the job looks for replacement cases at a reminder level; each level is told once, so later ticks write nothing. */
export const REPLACEMENT_NOTICE_TICK_MS = 60 * 60_000;

/**
 * Runs `ReplacementNoticesService.raiseDue()` every hour (T-1719, FLOW-043), so the 3, 1 and 0 day reminders go out with
 * nobody signed in. `start()` is called from `main.ts` only, so no test app writes notices by itself. The notice key is
 * unique per person, so a second API instance, or two runs, only finds everything already told. A failed tick is logged
 * and the next one tries again.
 */
@Injectable()
export class ReplacementNoticeRunner implements OnModuleDestroy {
  private readonly logger = new Logger(ReplacementNoticeRunner.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly notices: ReplacementNoticesService) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(
      () => void this.tick(),
      REPLACEMENT_NOTICE_TICK_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One run; never throws. Returns notices written. */
  async tick(): Promise<number> {
    try {
      return await this.notices.raiseDue();
    } catch (error) {
      this.logger.error(
        `Replacement notice tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return 0;
    }
  }
}
