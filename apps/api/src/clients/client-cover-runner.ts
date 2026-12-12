import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { COVER_TICK_MS } from '../requirements/requirement-cover-runner.js';
import { ClientCoversService } from './client-covers.service.js';

/**
 * Starts and ends client-manager covers (T-1901), on the requirement covers' ten-minute tick. `start()` is called from
 * `main.ts` only, so no test app moves a client by itself; a second API instance finds nothing left to do (each step is a
 * guarded update).
 */
@Injectable()
export class ClientCoverRunner implements OnModuleDestroy {
  private readonly logger = new Logger(ClientCoverRunner.name);
  private timer: NodeJS.Timeout | undefined;
  /** A slow tick is not overlapped by the next one. */
  private running = false;

  constructor(private readonly covers: ClientCoversService) {}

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
    if (this.running) return;
    this.running = true;
    try {
      await this.covers.processDue();
    } catch (error) {
      this.logger.error(
        `Client cover tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    } finally {
      this.running = false;
    }
  }
}
