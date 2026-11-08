import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { API_KEYS_MAX, API_KEY_PREFIX } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PaginationQuery, pageArgs } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ApiKeyPage,
  ApiKeyResponse,
  ApiKeySecretResponse,
} from './dto/api-key.response.js';
import type { CreateApiKeyDto } from './dto/create-api-key.dto.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;

const SELECT = {
  id: true,
  name: true,
  keyPrefix: true,
  lastUsedAt: true,
  revokedAt: true,
  createdAt: true,
  createdBy: { select: { name: true } },
} as const;
type Row = Prisma.ApiKeyGetPayload<{ select: typeof SELECT }>;

/** The stored form of a key: its SHA-256. A key is 32 random bytes, so a plain hash is enough (no password stretching). */
export const hashApiKey = (key: string): string =>
  createHash('sha256').update(key).digest('hex');

const toResponse = (r: Row): ApiKeyResponse => ({
  id: r.id,
  name: r.name,
  keyPrefix: r.keyPrefix,
  lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
  revokedAt: r.revokedAt?.toISOString() ?? null,
  createdByName: r.createdBy.name,
  createdAt: r.createdAt.toISOString(),
});

/**
 * Public API keys (T-1571, D-1100). Owner only (the controller's `@Roles`); every read and write is for the caller's
 * agency, taken from the session. The key is in the reply of the call that makes it and nowhere else; only its hash is
 * stored, and it is never logged.
 */
@Injectable()
export class ApiKeysService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, query: PaginationQuery): Promise<ApiKeyPage> {
    const where: Prisma.ApiKeyWhereInput = { agencyId: caller.agencyId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.apiKey.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.apiKey.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateApiKeyDto,
  ): Promise<ApiKeySecretResponse> {
    const key = `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    const row = await this.prisma.$transaction(async (tx) => {
      // The agency row is the lock, so two creations cannot both slip under the cap.
      await tx.$queryRaw`SELECT "id" FROM "agencies" WHERE "id" = ${caller.agencyId} FOR UPDATE`;
      const live = await tx.apiKey.count({
        where: { agencyId: caller.agencyId, revokedAt: null },
      });
      if (live >= API_KEYS_MAX) {
        throw new UnprocessableEntityException(
          `You can have at most ${API_KEYS_MAX} live API keys. Revoke one you no longer use first.`,
        );
      }
      const created = await tx.apiKey.create({
        data: {
          id: randomUUID(),
          agencyId: caller.agencyId,
          name: dto.name,
          keyPrefix: key.slice(0, API_KEY_PREFIX.length + 6),
          keyHash: hashApiKey(key),
          createdById: caller.id,
        },
        select: SELECT,
      });
      await tx.apiKeyChange.create({
        data: { apiKeyId: created.id, kind: 'CREATED', changedById: caller.id },
      });
      return created;
    });
    return { ...toResponse(row), key };
  }

  /** Revokes a live key of the caller's agency. A key already revoked answers the same as one that is not there. */
  async revoke(caller: Caller, id: string): Promise<ApiKeyResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.apiKey.updateMany({
        where: { id, agencyId: caller.agencyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (count === 0) throw new NotFoundException('API key not found.');
      await tx.apiKeyChange.create({
        data: { apiKeyId: id, kind: 'REVOKED', changedById: caller.id },
      });
      return tx.apiKey.findFirstOrThrow({
        where: { id, agencyId: caller.agencyId },
        select: SELECT,
      });
    });
    return toResponse(row);
  }
}
