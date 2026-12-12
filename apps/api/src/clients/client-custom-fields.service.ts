import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CLIENT_CUSTOM_FIELDS_MAX } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientWriteScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ArchiveClientCustomFieldDto,
  ClientCustomFieldEditPage,
  ClientCustomFieldList,
  ClientCustomFieldResponse,
  ClientCustomFieldSnapshot,
  CreateClientCustomFieldDto,
  UpdateClientCustomFieldDto,
} from './dto/client-custom-fields.dto.js';
import {
  CLIENT_CUSTOM_FIELD_ORDER,
  CLIENT_CUSTOM_FIELD_SELECT,
} from './client-custom-field-select.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const PERSON = { select: { id: true, name: true } } as const;

export const FIELD_NOT_FOUND = 'This field was not found.';
export const FIELDS_FULL = `A client can have at most ${CLIENT_CUSTOM_FIELDS_MAX} submission fields. Remove one first.`;
export const CHOICE_NEEDS_OPTIONS = 'Give a choice field at least one option.';
export const LABEL_TAKEN = 'This client already has a field with that name.';

function snapshot(field: ClientCustomFieldResponse): ClientCustomFieldSnapshot {
  return {
    label: field.label,
    type: field.type,
    options: [...field.options],
    required: field.required,
    position: field.position,
  };
}

function sameSnapshot(
  a: ClientCustomFieldSnapshot,
  b: ClientCustomFieldSnapshot,
): boolean {
  return (
    a.label === b.label &&
    a.type === b.type &&
    a.required === b.required &&
    a.position === b.position &&
    a.options.length === b.options.length &&
    a.options.every((o, i) => o === b.options[i])
  );
}

/** Only a CHOICE field keeps options, and it needs at least one. */
function optionsFor(
  type: ClientCustomFieldSnapshot['type'],
  options: readonly string[],
): string[] {
  if (type !== 'CHOICE') return [];
  if (options.length === 0) throw new BadRequestException(CHOICE_NEEDS_OPTIONS);
  return [...options];
}

/**
 * A client's own submission fields (T-2457, D-22457, CH-27): extra questions answered when a candidate is put forward to
 * one of its jobs. The Owner and the client's Manager keep them (`clientWriteScope`; out of scope is 404); every add,
 * change and removal writes one `client_custom_field_edits` row in the same transaction, under the client's row lock so
 * the cap of `CLIENT_CUSTOM_FIELDS_MAX` live fields holds.
 */
@Injectable()
export class ClientCustomFieldsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, clientId: string): Promise<ClientCustomFieldList> {
    await this.assertClient(this.prisma, caller, clientId);
    const items = await this.prisma.clientCustomField.findMany({
      where: { clientId, archivedAt: null },
      select: CLIENT_CUSTOM_FIELD_SELECT,
      orderBy: CLIENT_CUSTOM_FIELD_ORDER,
      take: CLIENT_CUSTOM_FIELDS_MAX,
    });
    return { items };
  }

  async create(
    caller: Caller,
    clientId: string,
    dto: CreateClientCustomFieldDto,
  ): Promise<ClientCustomFieldResponse> {
    const options = optionsFor(dto.type, dto.options ?? []);
    return this.write(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertClient(tx, caller, clientId);
      const live = await tx.clientCustomField.findMany({
        where: { clientId, archivedAt: null },
        select: { position: true },
        orderBy: [{ position: 'desc' }],
        take: CLIENT_CUSTOM_FIELDS_MAX,
      });
      if (live.length >= CLIENT_CUSTOM_FIELDS_MAX) {
        throw new BadRequestException(FIELDS_FULL);
      }
      await this.assertLabelFree(tx, clientId, dto.label, null);
      const position = dto.position ?? (live[0] ? live[0].position + 1 : 0);
      const field = await tx.clientCustomField.create({
        data: {
          agencyId: caller.agencyId,
          clientId,
          label: dto.label,
          type: dto.type,
          options,
          required: dto.required ?? false,
          position,
        },
        select: CLIENT_CUSTOM_FIELD_SELECT,
      });
      await tx.clientCustomFieldEdit.create({
        data: {
          clientId,
          fieldId: field.id,
          action: 'CREATED',
          after: { ...snapshot(field) },
          reason: dto.reason ?? null,
          changedById: caller.id,
        },
      });
      return field;
    });
  }

  async update(
    caller: Caller,
    clientId: string,
    id: string,
    dto: UpdateClientCustomFieldDto,
  ): Promise<ClientCustomFieldResponse> {
    return this.write(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertClient(tx, caller, clientId);
      const current = await this.liveField(tx, clientId, id);
      const before = snapshot(current);
      const type = dto.type ?? current.type;
      const after: ClientCustomFieldSnapshot = {
        label: dto.label ?? current.label,
        type,
        options: optionsFor(type, dto.options ?? current.options),
        required: dto.required ?? current.required,
        position: dto.position ?? current.position,
      };
      if (sameSnapshot(before, after)) return current;
      if (after.label.toLowerCase() !== before.label.toLowerCase()) {
        await this.assertLabelFree(tx, clientId, after.label, id);
      }
      const field = await tx.clientCustomField.update({
        where: { id },
        data: after,
        select: CLIENT_CUSTOM_FIELD_SELECT,
      });
      await tx.clientCustomFieldEdit.create({
        data: {
          clientId,
          fieldId: id,
          action: 'UPDATED',
          before: { ...before },
          after: { ...after },
          reason: dto.reason ?? null,
          changedById: caller.id,
        },
      });
      return field;
    });
  }

  async archive(
    caller: Caller,
    clientId: string,
    id: string,
    dto: ArchiveClientCustomFieldDto,
  ): Promise<ClientCustomFieldResponse> {
    return this.write(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertClient(tx, caller, clientId);
      const current = await this.liveField(tx, clientId, id);
      await tx.clientCustomField.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
      await tx.clientCustomFieldEdit.create({
        data: {
          clientId,
          fieldId: id,
          action: 'ARCHIVED',
          before: { ...snapshot(current) },
          reason: dto.reason ?? null,
          changedById: caller.id,
        },
      });
      return current;
    });
  }

  async edits(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<ClientCustomFieldEditPage> {
    await this.assertClient(this.prisma, caller, clientId);
    const where: Prisma.ClientCustomFieldEditWhereInput = { clientId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientCustomFieldEdit.findMany({
        where,
        select: {
          id: true,
          fieldId: true,
          action: true,
          before: true,
          after: true,
          reason: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientCustomFieldEdit.count({ where }),
    ]);
    return {
      items: rows.map(({ createdAt, before, after, ...row }) => ({
        ...row,
        // Written only by this service as a snapshot object.
        before: (before as ClientCustomFieldSnapshot | null) ?? null,
        after: (after as ClientCustomFieldSnapshot | null) ?? null,
        createdAt: createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Runs a write; a label taken by a racing write (the partial unique index) answers the same 400. */
  private async write<T>(
    run: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(run);
    } catch (error) {
      if (isUniqueViolation(error)) throw new BadRequestException(LABEL_TAKEN);
      throw error;
    }
  }

  private async assertClient(
    db: Prisma.TransactionClient,
    caller: Caller,
    clientId: string,
  ): Promise<void> {
    const client = await db.client.findFirst({
      where: { AND: [{ id: clientId }, clientWriteScope(caller)] },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(CLIENT_NOT_FOUND);
  }

  private async liveField(
    tx: Prisma.TransactionClient,
    clientId: string,
    id: string,
  ): Promise<ClientCustomFieldResponse> {
    const field = await tx.clientCustomField.findFirst({
      where: { id, clientId, archivedAt: null },
      select: CLIENT_CUSTOM_FIELD_SELECT,
    });
    if (!field) throw new NotFoundException(FIELD_NOT_FOUND);
    return field;
  }

  private async assertLabelFree(
    tx: Prisma.TransactionClient,
    clientId: string,
    label: string,
    exceptId: string | null,
  ): Promise<void> {
    const taken = await tx.clientCustomField.findFirst({
      where: {
        clientId,
        archivedAt: null,
        label: { equals: label, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw new BadRequestException(LABEL_TAKEN);
  }
}
