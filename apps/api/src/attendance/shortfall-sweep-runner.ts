import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { AttendanceService } from './attendance.service.js';

/** How often the sweep looks for shifts that have ended; a day is raised once, so later ticks write nothing. */
export const SHORTFALL_SWEEP_TICK_MS = 10 * 60_000;

/**
 * Runs `AttendanceService.sweepShortfalls()` every ten minutes (T-2042, NEW-017, ORG-058), so a shortfall is raised
 * at the shift end with nobody signed in, also for a person who never checks out. `start()` is called from `main.ts`
 * only, so no test app raises shortfalls by itself. The shortfall is unique per day, so a second API instance, or two
 * runs, finds it already raised. A failed tick is logged and the next one tries again.
 */
@Injectable()
export class ShortfallSweepRunner implements OnModuleDestroy {
  private readonly logger = new Logger(ShortfallSweepRunner.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly attendance: AttendanceService) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), SHORTFALL_SWEEP_TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One run; never throws. Returns shortfalls raised. */
  async tick(): Promise<number> {
    try {
      return await this.attendance.sweepShortfalls();
    } catch (error) {
      this.logger.error(
        `Shortfall sweep tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return 0;
    }
  }
}
