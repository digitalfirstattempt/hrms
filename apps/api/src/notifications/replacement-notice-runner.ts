import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { DueDateNoticesService } from './due-date-notices.service.js';
import { IncentiveNoticesService } from './incentive-notices.service.js';
import { ReplacementNoticesService } from './replacement-notices.service.js';
import { VendorPayoutNoticesService } from './vendor-payout-notices.service.js';

/** How often the job looks for replacement cases at a reminder level; each level is told once, so later ticks write nothing. */
export const REPLACEMENT_NOTICE_TICK_MS = 60 * 60_000;

/**
 * Runs `ReplacementNoticesService.raiseDue()` every hour (T-1719, FLOW-043), so the 3, 1 and 0 day reminders go out with
 * nobody signed in. Since T-2342 (D-22342) the same tick runs `VendorPayoutNoticesService.raiseDue()`, the staff and
 * vendor payout-due reminders, in its own try so one failing sweep never stops the others. Since T-2435 (CH-07, D-22435)
 * it also runs `IncentiveNoticesService.raiseDue()`, the incentive due and overdue notices of the Owner, Accounts and
 * Managers, which before only came from the bell poll. Since T-2451 (CH-13, D-22451) it also runs
 * `DueDateNoticesService.raiseDue()`: contract, deposit and deployment ends, task and joining dates, meetings about to start,
 * and since T-2435a (D-22435a) replacement periods that ended. `start()` is called from
 * `main.ts` only, so no test app writes notices by itself. The notice keys are unique per person or vendor, so a second
 * API instance, or two runs, only finds everything already told. A failed sweep is logged and the next tick tries again.
 */
@Injectable()
export class ReplacementNoticeRunner implements OnModuleDestroy {
  private readonly logger = new Logger(ReplacementNoticeRunner.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly notices: ReplacementNoticesService,
    private readonly payoutNotices: VendorPayoutNoticesService,
    private readonly incentiveNotices: IncentiveNoticesService,
    private readonly dueDateNotices: DueDateNoticesService,
  ) {}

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

  /** One run of the four sweeps, each in its own try; never throws. Returns notices written. */
  async tick(): Promise<number> {
    return (
      (await this.sweep('Replacement', () => this.notices.raiseDue())) +
      (await this.sweep('Vendor payout', () => this.payoutNotices.raiseDue())) +
      (await this.sweep('Incentive', () => this.incentiveNotices.raiseDue())) +
      (await this.sweep('Due date', () => this.dueDateNotices.raiseDue()))
    );
  }

  private async sweep(
    name: string,
    run: () => Promise<number>,
  ): Promise<number> {
    try {
      return await run();
    } catch (error) {
      this.logger.error(
        `${name} notice tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return 0;
    }
  }
}
