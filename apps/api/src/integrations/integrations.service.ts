import { inAgency } from '../common/agency.js';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  INTEGRATIONS_MAX,
  WEBHOOK_MAX_PENDING,
  WEBHOOK_PING,
  isWebhookEvent,
  type IntegrationChangeKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PaginationQuery, pageArgs } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateIntegrationDto } from './dto/create-integration.dto.js';
import type {
  IntegrationChangePage,
  IntegrationPage,
  IntegrationResponse,
  IntegrationSecretResponse,
  WebhookDeliveryPage,
  WebhookDeliveryResponse,
} from './dto/integration.response.js';
import type { ListDeliveriesQuery } from './dto/list-deliveries.query.js';
import type { ListIntegrationsQuery } from './dto/list-integrations.query.js';
import type { UpdateIntegrationDto } from './dto/update-integration.dto.js';
import { IntegrationSecret } from './integration-secret.js';
import { WebhookDeliveryService } from './webhook-delivery.service.js';
import { parseTargetUrl } from './webhook-target.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;

const NOT_FOUND = 'Integration not found.';
const DELIVERY_NOT_FOUND = 'Delivery not found.';
/** Shortest wait between two test pings of one integration. */
const TEST_PING_GAP_MS = 10_000;
const QUEUE_FULL =
  'This integration has too many deliveries waiting. Try again once they are sent.';
const TEST_TOO_SOON = 'A test was just sent. Wait a few seconds and try again.';

const SELECT = {
  id: true,
  name: true,
  targetUrl: true,
  events: true,
  secretHint: true,
  active: true,
  archivedAt: true,
  createdAt: true,
  createdBy: { select: { name: true } },
} as const;
type Row = Prisma.IntegrationGetPayload<{ select: typeof SELECT }>;

const DELIVERY_SELECT = {
  id: true,
  event: true,
  status: true,
  attempts: true,
  nextAttemptAt: true,
  lastStatusCode: true,
  lastError: true,
  deliveredAt: true,
  createdAt: true,
} as const;

/**
 * Integrations (T-872, F-139, D-303 to D-305). Owner only (the controller's `@Roles`); the whole agency has one list, so
 * there is no data-scope builder. Every step writes an `integration_changes` row in the same transaction. The signing
 * secret is in the reply of the call that makes or replaces it and nowhere else; a URL or secret is never logged.
 */
@Injectable()
export class IntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: IntegrationSecret,
    private readonly deliveries: WebhookDeliveryService,
  ) {}

  async list(
    caller: Caller,
    query: ListIntegrationsQuery,
  ): Promise<IntegrationPage> {
    // An integration belongs to the agency of the Owner who made it (T-822, D-600).
    const where: Prisma.IntegrationWhereInput = {
      createdBy: inAgency(caller),
      archivedAt: query.archived ? { not: null } : null,
      ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.integration.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.integration.count({ where }),
    ]);
    const counts = await this.prisma.webhookDelivery.groupBy({
      by: ['integrationId', 'status'],
      where: {
        integrationId: { in: rows.map((r) => r.id) },
        status: { in: ['PENDING', 'FAILED'] },
      },
      _count: { _all: true },
    });
    const count = (id: string, status: 'PENDING' | 'FAILED') =>
      counts.find((c) => c.integrationId === id && c.status === status)?._count
        ._all ?? 0;
    return {
      items: rows.map((r) =>
        toResponse(r, count(r.id, 'PENDING'), count(r.id, 'FAILED')),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateIntegrationDto,
  ): Promise<IntegrationSecretResponse> {
    this.assertTarget(dto.targetUrl);
    const id = randomUUID();
    const secret = this.secrets.generate();
    const sealed = this.secrets.seal(id, secret);
    const row = await this.prisma.$transaction(async (tx) => {
      // One lock per agency, so two parallel creates cannot both pass the cap check.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`integrations:${caller.agencyId}`}))`;
      const live = await tx.integration.count({
        where: { archivedAt: null, createdBy: inAgency(caller) },
      });
      if (live >= INTEGRATIONS_MAX) {
        throw new UnprocessableEntityException(
          `You can have at most ${INTEGRATIONS_MAX} integrations. Archive one you no longer use first.`,
        );
      }
      const created = await tx.integration.create({
        data: {
          id,
          name: dto.name,
          targetUrl: dto.targetUrl,
          events: dto.events,
          secretCipher: sealed.cipher,
          secretHint: sealed.hint,
          createdById: caller.id,
        },
        select: SELECT,
      });
      await this.log(tx, id, 'CREATED', caller);
      return created;
    });
    return { ...toResponse(row, 0, 0), secret };
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateIntegrationDto,
  ): Promise<IntegrationResponse> {
    if (dto.targetUrl !== undefined) this.assertTarget(dto.targetUrl);
    const data = {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.targetUrl !== undefined ? { targetUrl: dto.targetUrl } : {}),
      ...(dto.events !== undefined ? { events: dto.events } : {}),
    };
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.integration.updateMany({
        where: { id, archivedAt: null, createdBy: inAgency(caller) },
        data,
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      // A request that names no field changes nothing, so it writes no step (like a repeat pause).
      if (Object.keys(data).length > 0) {
        await this.log(tx, id, 'UPDATED', caller);
      }
    });
    return this.read(caller, id);
  }

  /** Pauses (`active` false) or resumes. A step that changes nothing writes nothing. */
  async setActive(
    caller: Caller,
    id: string,
    active: boolean,
  ): Promise<IntegrationResponse> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.integration.updateMany({
        where: {
          id,
          archivedAt: null,
          active: !active,
          createdBy: inAgency(caller),
        },
        data: { active },
      });
      if (count === 0) {
        const exists = await tx.integration.findFirst({
          where: { id, archivedAt: null, createdBy: inAgency(caller) },
          select: { id: true },
        });
        if (!exists) throw new NotFoundException(NOT_FOUND);
        return;
      }
      await this.log(tx, id, active ? 'RESUMED' : 'PAUSED', caller);
    });
    return this.read(caller, id);
  }

  /** Archives it and ends what was waiting: those deliveries are FAILED with a sentence, so nothing waits on a closed integration. */
  async archive(caller: Caller, id: string): Promise<IntegrationResponse> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.integration.updateMany({
        where: { id, archivedAt: null, createdBy: inAgency(caller) },
        data: { active: false, archivedAt: new Date() },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      await tx.webhookDelivery.updateMany({
        where: { integrationId: id, status: 'PENDING' },
        data: { status: 'FAILED', lastError: 'The integration was archived.' },
      });
      await this.log(tx, id, 'ARCHIVED', caller);
    });
    return this.read(caller, id);
  }

  /** A new secret; the old one stops working at once. Shown once, in this reply. */
  async rotateSecret(
    caller: Caller,
    id: string,
  ): Promise<IntegrationSecretResponse> {
    const secret = this.secrets.generate();
    const sealed = this.secrets.seal(id, secret);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.integration.updateMany({
        where: { id, archivedAt: null, createdBy: inAgency(caller) },
        data: { secretCipher: sealed.cipher, secretHint: sealed.hint },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      await this.log(tx, id, 'SECRET_ROTATED', caller);
    });
    return { ...(await this.read(caller, id)), secret };
  }

  /** Sends a `webhook.ping` now and answers with its outcome. 409 while paused. */
  async sendTest(caller: Caller, id: string): Promise<WebhookDeliveryResponse> {
    const integration = await this.prisma.integration.findFirst({
      where: { id, archivedAt: null, createdBy: inAgency(caller) },
      select: {
        active: true,
        createdBy: { select: { agency: { select: { name: true } } } },
      },
    });
    if (!integration) throw new NotFoundException(NOT_FOUND);
    if (!integration.active) {
      throw new ConflictException(
        'This integration is paused. Resume it to send a test.',
      );
    }
    const [pending, recent] = await Promise.all([
      this.prisma.webhookDelivery.count({
        where: { integrationId: id, status: 'PENDING' },
      }),
      this.prisma.webhookDelivery.count({
        where: {
          integrationId: id,
          event: WEBHOOK_PING,
          createdAt: { gte: new Date(Date.now() - TEST_PING_GAP_MS) },
        },
      }),
    ]);
    if (pending >= WEBHOOK_MAX_PENDING) throw new ConflictException(QUEUE_FULL);
    if (recent > 0) {
      throw new HttpException(TEST_TOO_SOON, HttpStatus.TOO_MANY_REQUESTS);
    }
    const created = await this.prisma.webhookDelivery.create({
      data: {
        integrationId: id,
        event: WEBHOOK_PING,
        payload: {
          message: `This is a test from ${integration.createdBy.agency.name}.`,
        },
        nextAttemptAt: new Date(),
      },
      select: { id: true },
    });
    await this.deliveries.sendNow(created.id);
    return this.prisma.webhookDelivery
      .findUniqueOrThrow({ where: { id: created.id }, select: DELIVERY_SELECT })
      .then(toDelivery);
  }

  async listDeliveries(
    caller: Caller,
    id: string,
    query: ListDeliveriesQuery,
  ): Promise<WebhookDeliveryPage> {
    await this.read(caller, id);
    const where: Prisma.WebhookDeliveryWhereInput = {
      integrationId: id,
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.webhookDelivery.findMany({
        where,
        select: DELIVERY_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.webhookDelivery.count({ where }),
    ]);
    return {
      items: rows.map(toDelivery),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Puts a FAILED delivery back in the queue with a fresh set of tries. 409 for any other status. */
  async retryDelivery(
    caller: Caller,
    id: string,
    deliveryId: string,
  ): Promise<WebhookDeliveryResponse> {
    const { count } = await this.prisma.webhookDelivery.updateMany({
      where: {
        id: deliveryId,
        integrationId: id,
        status: 'FAILED',
        integration: { archivedAt: null, createdBy: inAgency(caller) },
      },
      data: {
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: new Date(),
        lastError: null,
      },
    });
    if (count === 0) {
      const found = await this.prisma.webhookDelivery.findFirst({
        where: {
          id: deliveryId,
          integrationId: id,
          integration: { createdBy: inAgency(caller) },
        },
        select: { id: true, integration: { select: { archivedAt: true } } },
      });
      if (!found) throw new NotFoundException(DELIVERY_NOT_FOUND);
      if (found.integration.archivedAt !== null) {
        throw new ConflictException(
          'This integration is archived. Its deliveries cannot be retried.',
        );
      }
      throw new ConflictException('Only a failed delivery can be retried.');
    }
    return this.prisma.webhookDelivery
      .findUniqueOrThrow({ where: { id: deliveryId }, select: DELIVERY_SELECT })
      .then(toDelivery);
  }

  async listChanges(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<IntegrationChangePage> {
    await this.read(caller, id);
    const where = { integrationId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.integrationChange.findMany({
        where,
        select: {
          id: true,
          kind: true,
          createdAt: true,
          changedBy: { select: { name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.integrationChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        changedByName: r.changedBy.name,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private assertTarget(text: string): void {
    const parsed = parseTargetUrl(text);
    if (!parsed.ok) throw new BadRequestException(parsed.message);
  }

  /** One integration, archived ones too; 404 when unknown. */
  private async read(caller: Caller, id: string): Promise<IntegrationResponse> {
    const row = await this.prisma.integration.findFirst({
      where: { id, createdBy: inAgency(caller) },
      select: SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const grouped = await this.prisma.webhookDelivery.groupBy({
      by: ['status'],
      where: { integrationId: id, status: { in: ['PENDING', 'FAILED'] } },
      _count: { _all: true },
    });
    const count = (s: string) =>
      grouped.find((g) => g.status === s)?._count._all ?? 0;
    return toResponse(row, count('PENDING'), count('FAILED'));
  }

  private log(
    tx: Prisma.TransactionClient,
    integrationId: string,
    kind: IntegrationChangeKind,
    caller: Caller,
  ) {
    return tx.integrationChange.create({
      data: { integrationId, kind, changedById: caller.id },
    });
  }
}

function toResponse(
  row: Row,
  pendingCount: number,
  failedCount: number,
): IntegrationResponse {
  return {
    id: row.id,
    name: row.name,
    targetUrl: row.targetUrl,
    events: row.events.filter(isWebhookEvent),
    secretHint: row.secretHint,
    active: row.active,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    pendingCount,
    failedCount,
    createdByName: row.createdBy.name,
    createdAt: row.createdAt.toISOString(),
  };
}

function toDelivery(
  row: Prisma.WebhookDeliveryGetPayload<{ select: typeof DELIVERY_SELECT }>,
): WebhookDeliveryResponse {
  return {
    id: row.id,
    event: row.event,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.nextAttemptAt.toISOString(),
    lastStatusCode: row.lastStatusCode,
    lastError: row.lastError,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
