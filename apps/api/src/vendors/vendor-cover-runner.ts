import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { COVER_TICK_MS } from '../requirements/requirement-cover-runner.js';
import { VendorCoversService } from './vendor-covers.service.js';

/**
 * Starts and ends vendor covers (T-2315), on the requirement covers' ten-minute tick. `start()` is called from
 * `main.ts` only, so no test app re-maps a vendor by itself; a second API instance finds nothing left to do (each step is a
 * guarded update).
 */
@Injectable()
export class VendorCoverRunner implements OnModuleDestroy {
  private readonly logger = new Logger(VendorCoverRunner.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly covers: VendorCoversService) {}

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
        `Vendor cover tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }
}
