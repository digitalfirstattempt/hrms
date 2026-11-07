import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { AgencyRegistrationNoticesService } from './agency-registration-notices.service.js';

/** How often the job looks for stale unconfirmed registrations. */
export const REGISTRATION_CLEANUP_TICK_MS = 60 * 60_000;

/**
 * Deletes unconfirmed agency registrations past the keep time every hour (T-1511, D-860). `start()` is called from
 * `main.ts` only, so no test app deletes by itself; a second API instance would only find nothing left.
 */
@Injectable()
export class AgencyRegistrationCleanupRunner implements OnModuleDestroy {
  private readonly logger = new Logger(AgencyRegistrationCleanupRunner.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly notices: AgencyRegistrationNoticesService) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(
      () => void this.tick(),
      REGISTRATION_CLEANUP_TICK_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick(): Promise<void> {
    try {
      await this.notices.purgeUnconfirmed();
    } catch (error) {
      this.logger.error(
        `Registration cleanup failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }
}
