import { Injectable, Logger } from '@nestjs/common';
import {
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_MAX_PENDING,
  WEBHOOK_RETRY_MINUTES,
  type WebhookEvent,
} from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { IntegrationSecret } from './integration-secret.js';
import { signWebhook } from './webhook-signature.js';
import { parseTargetUrl } from './webhook-target.js';
import { TransportError, WebhookTransport } from './webhook-transport.js';

/** Deliveries one tick takes, so a tick never runs longer than a few receiver time limits. */
const BATCH = 20;
/** A claimed delivery that is not finished within this is due again (the server stopped mid-try); the try still counts. */
const LEASE_MS = 2 * 60_000;
const INTERRUPTED =
  'The server stopped during the last try. It may not have gone out.';
const DELIVERY_SELECT = {
  id: true,
  event: true,
  payload: true,
  attempts: true,
  nextAttemptAt: true,
  createdAt: true,
  integration: { select: { id: true, targetUrl: true, secretCipher: true } },
} as const;
type Due = Prisma.WebhookDeliveryGetPayload<{ select: typeof DELIVERY_SELECT }>;
/** How one send went: a 2xx answer, a failure worth retrying, or one that ends the delivery at once. */
type TryResult =
  | { kind: 'delivered'; status: number }
  | { kind: 'retry'; status: number | null; message: string }
  | { kind: 'final'; message: string };

/** Something else that reacts to an event once `emit` has queued it (workflow automation, T-871, D-319). */
export type EventListener = (
  event: WebhookEvent,
  data: Prisma.InputJsonObject,
  agencyId: string,
) => Promise<void>;

/**
 * Queues and sends webhook deliveries (T-872, D-305). `emit` writes one PENDING row per live integration that subscribed;
 * `runDue(now)` sends what is due, from one in-process timer (`WebhookRunner`, started from `main.ts`) that, like the other
 * runners, assumes one API instance. A try that does not get a 2xx is retried after 1, 5, 30 and 120 minutes; the fifth
 * failure ends it as FAILED. An integration holds at most `WEBHOOK_MAX_PENDING` waiting rows. Nothing here throws into a caller.
 */
@Injectable()
export class WebhookDeliveryService {
  private readonly logger = new Logger(WebhookDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: IntegrationSecret,
    private readonly transport: WebhookTransport,
  ) {}

  private readonly listeners: EventListener[] = [];

  /** Registers a reaction to every emitted event. It runs after the deliveries are queued; its failure never reaches the caller. */
  listen(listener: EventListener): void {
    this.listeners.push(listener);
  }

  /** Queues `event` for every live integration subscribed to it, then tells the listeners. A failure is logged and swallowed: the business action already happened. */
  async emit(
    event: WebhookEvent,
    data: Prisma.InputJsonObject,
    agencyId: string,
  ): Promise<void> {
    await this.queue(event, data, agencyId);
    for (const listener of this.listeners) {
      try {
        await listener(event, data, agencyId);
      } catch (error) {
        this.logger.error(
          `A listener failed on ${event}: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
  }

  private async queue(
    event: WebhookEvent,
    data: Prisma.InputJsonObject,
    agencyId: string,
  ): Promise<void> {
    try {
      // Only the integrations of the agency the event happened in (T-822, D-600): an integration belongs to its creator's agency.
      const integrations = await this.prisma.integration.findMany({
        where: {
          active: true,
          archivedAt: null,
          events: { has: event },
          createdBy: { agencyId },
        },
        select: { id: true },
      });
      if (integrations.length === 0) return;
      const ids = integrations.map((i) => i.id);
      const pending = await this.prisma.webhookDelivery.groupBy({
        by: ['integrationId'],
        where: { integrationId: { in: ids }, status: 'PENDING' },
        _count: { _all: true },
      });
      const full = new Set(
        pending
          .filter((p) => p._count._all >= WEBHOOK_MAX_PENDING)
          .map((p) => p.integrationId),
      );
      if (full.size > 0) {
        this.logger.warn(
          `Webhook queue full for ${full.size} integration(s); dropped ${event}.`,
        );
      }
      const open = ids.filter((id) => !full.has(id));
      if (open.length === 0) return;
      const now = new Date();
      await this.prisma.webhookDelivery.createMany({
        data: open.map((integrationId) => ({
          integrationId,
          event,
          payload: data,
          nextAttemptAt: now,
        })),
      });
    } catch (error) {
      this.logger.error(
        `Could not queue ${event}: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }

  /** Sends every delivery that is due at `now`, at most `BATCH` of them. Returns how many it tried. */
  async runDue(now: Date = new Date()): Promise<number> {
    // A stop during the last try leaves a PENDING row with every try used. Close it before anything else, or its
    // claim would pass the attempts CHECK and fail every tick (the oldest row sorts first).
    await this.prisma.webhookDelivery.updateMany({
      where: {
        status: 'PENDING',
        attempts: { gte: WEBHOOK_MAX_ATTEMPTS },
        nextAttemptAt: { lte: now },
      },
      data: { status: 'FAILED', lastError: INTERRUPTED },
    });
    const due = await this.prisma.webhookDelivery.findMany({
      where: {
        status: 'PENDING',
        attempts: { lt: WEBHOOK_MAX_ATTEMPTS },
        nextAttemptAt: { lte: now },
        integration: { active: true, archivedAt: null },
      },
      orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
      take: BATCH,
      select: DELIVERY_SELECT,
    });
    // One row's failure never rejects the batch.
    const results = await Promise.allSettled(
      due.map((row) => this.attempt(row, now)),
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.error(
          `Webhook try crashed: ${result.reason instanceof Error ? result.reason.name : 'unknown error'}`,
        );
      }
    }
    return results.filter((r) => r.status === 'fulfilled' && r.value).length;
  }

  /** Tries one delivery now (the Owner's "Send test"). Same claim, send and outcome as the timer. */
  async sendNow(id: string): Promise<void> {
    const row = await this.prisma.webhookDelivery.findFirst({
      where: { id, status: 'PENDING' },
      select: DELIVERY_SELECT,
    });
    if (row) await this.attempt(row, new Date());
  }

  /** The claim is a guarded update, so two ticks (or a tick and "Send test") never send the same try twice. */
  private async attempt(row: Due, now: Date): Promise<boolean> {
    const claimed = await this.prisma.webhookDelivery.updateMany({
      where: {
        id: row.id,
        status: 'PENDING',
        attempts: row.attempts,
        nextAttemptAt: row.nextAttemptAt,
        // A row with every try used is closed by `runDue`, never claimed again.
        AND: { attempts: { lt: WEBHOOK_MAX_ATTEMPTS } },
      },
      data: {
        attempts: { increment: 1 },
        nextAttemptAt: new Date(now.getTime() + LEASE_MS),
      },
    });
    if (claimed.count === 0) return false;
    const attempts = row.attempts + 1;
    const result = await this.tryOnce(row, now);
    // Recording happens outside the try that sends: a database error while saving a 2xx answer must not be treated as a
    // failed try (it would schedule a second send of a delivery the receiver already has). The row is left claimed and a
    // saving error reaches `runDue`, which logs it.
    if (result.kind === 'delivered') {
      await this.finish(row.id, attempts, {
        status: 'DELIVERED',
        lastStatusCode: result.status,
        lastError: null,
        deliveredAt: new Date(),
      });
    } else if (result.kind === 'final') {
      await this.finish(row.id, attempts, {
        status: 'FAILED',
        lastStatusCode: null,
        lastError: result.message,
      });
    } else {
      await this.fail(row.id, attempts, now, result.status, result.message);
    }
    return true;
  }

  /** Sends once and says how it went. Never throws: every send failure becomes a result. */
  private async tryOnce(row: Due, now: Date): Promise<TryResult> {
    try {
      const { status } = await this.send(row, now);
      if (status >= 200 && status < 300) return { kind: 'delivered', status };
      return {
        kind: 'retry',
        status,
        message: `The receiver answered ${status}.`,
      };
    } catch (error) {
      if (error instanceof SecretUnreadable) {
        return { kind: 'final', message: error.message };
      }
      if (error instanceof TransportError) {
        return { kind: 'retry', status: null, message: error.message };
      }
      this.logger.error(
        `Webhook try failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return {
        kind: 'retry',
        status: null,
        message: 'The delivery could not be sent.',
      };
    }
  }

  private async send(row: Due, now: Date): Promise<{ status: number }> {
    const target = parseTargetUrl(row.integration.targetUrl);
    if (!target.ok) throw new TransportError('The address is not allowed.');
    let secret: string;
    try {
      secret = this.secrets.open(
        row.integration.id,
        row.integration.secretCipher,
      );
    } catch {
      throw new SecretUnreadable();
    }
    const body = JSON.stringify({
      id: row.id,
      event: row.event,
      createdAt: row.createdAt.toISOString(),
      data: row.payload,
    });
    const timestamp = String(Math.floor(now.getTime() / 1000));
    return this.transport.post(
      target.url,
      {
        'Content-Type': 'application/json',
        'User-Agent': 'FirstAttempt-Webhooks/1',
        'X-FA-Event': row.event,
        'X-FA-Delivery': row.id,
        'X-FA-Timestamp': timestamp,
        'X-FA-Signature': signWebhook(secret, timestamp, body),
      },
      body,
    );
  }

  private async fail(
    id: string,
    attempts: number,
    now: Date,
    lastStatusCode: number | null,
    lastError: string,
  ): Promise<void> {
    const wait = WEBHOOK_RETRY_MINUTES[attempts - 1];
    if (attempts >= WEBHOOK_MAX_ATTEMPTS || wait === undefined) {
      await this.finish(id, attempts, {
        status: 'FAILED',
        lastStatusCode,
        lastError,
      });
      return;
    }
    await this.finish(id, attempts, {
      status: 'PENDING',
      lastStatusCode,
      lastError,
      nextAttemptAt: new Date(now.getTime() + wait * 60_000),
    });
  }

  private async finish(
    id: string,
    attempts: number,
    data: Prisma.WebhookDeliveryUpdateManyMutationInput,
  ): Promise<void> {
    // Guarded on the try count the claim made, so a "retry" pressed meanwhile (attempts back to 0) is not overwritten.
    await this.prisma.webhookDelivery.updateMany({
      where: { id, status: 'PENDING', attempts },
      data,
    });
  }
}

class SecretUnreadable extends Error {
  constructor() {
    super('The signing secret could not be read. Replace it.');
  }
}
