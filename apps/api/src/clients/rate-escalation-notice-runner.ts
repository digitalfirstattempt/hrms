import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { RateEscalationNoticesService } from './rate-escalation-notices.service.js';

/** How often the job looks for schedules that became ready; the notice is written once, so a day's later ticks write nothing. */
export const RATE_ESCALATION_NOTICE_TICK_MS = 60 * 60_000;

/**
 * Runs `RateEscalationNoticesService.raiseDue()` every hour (T-1121, D-641), so each schedule is told on the first tick of
 * its `proposeFrom` day (India). `start()` is called from `main.ts` only, so no test app writes notices by itself; like the
 * retention runner it assumes one API instance, and a second one only finds everything already told. A failed job is
 * logged and the next tick tries again; the two jobs fail apart.
 */
@Injectable()
export class RateEscalationNoticeRunner implements OnModuleDestroy {
  private readonly logger = new Logger(RateEscalationNoticeRunner.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly notices: RateEscalationNoticesService) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(
      () => void this.tick(),
      RATE_ESCALATION_NOTICE_TICK_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Each job has its own try, so a failing schedule query never starves the agreement notices (and the reverse). */
  private async tick(): Promise<void> {
    await this.run(() => this.notices.raiseDue());
    await this.run(() => this.notices.raiseAgreementsDue());
  }

  private async run(job: () => Promise<unknown>): Promise<void> {
    try {
      await job();
    } catch (error) {
      this.logger.error(
        `Rate escalation notice tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }
}
