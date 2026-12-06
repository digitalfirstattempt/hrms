import { Injectable, NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientWriteScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  normalizeSubmissionFields,
  submissionFieldEditOf,
} from './client-submission-fields.js';
import type {
  ClientSubmissionFieldEditPage,
  ClientSubmissionFieldsResponse,
  SetClientSubmissionFieldsDto,
} from './dto/client-submission-fields.dto.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const PERSON = { select: { id: true, name: true } } as const;

/**
 * The extra candidate fields a client requires before a candidate is put forward (T-2316, D-22316, FLOW-029). The Owner and
 * a Manager (own clients only) set them; the change and its before and after are one audit row in the same transaction.
 */
@Injectable()
export class ClientSubmissionFieldsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(
    caller: Caller,
    clientId: string,
  ): Promise<ClientSubmissionFieldsResponse> {
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id: clientId }, clientWriteScope(caller)] },
      select: { requiredSubmissionFields: true },
    });
    if (!client) throw new NotFoundException(CLIENT_NOT_FOUND);
    return {
      fields: normalizeSubmissionFields(client.requiredSubmissionFields),
    };
  }

  async set(
    caller: Caller,
    clientId: string,
    dto: SetClientSubmissionFieldsDto,
  ): Promise<ClientSubmissionFieldsResponse> {
    const next = normalizeSubmissionFields(dto.fields);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      const client = await tx.client.findFirst({
        where: { AND: [{ id: clientId }, clientWriteScope(caller)] },
        select: { requiredSubmissionFields: true },
      });
      if (!client) throw new NotFoundException(CLIENT_NOT_FOUND);
      const edit = submissionFieldEditOf(client.requiredSubmissionFields, next);
      if (!edit) return;
      await tx.client.update({
        where: { id: clientId },
        data: { requiredSubmissionFields: edit.toFields },
      });
      await tx.clientSubmissionFieldEdit.create({
        data: {
          clientId,
          ...edit,
          reason: dto.reason ?? null,
          changedById: caller.id,
        },
      });
    });
    return { fields: next };
  }

  async edits(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<ClientSubmissionFieldEditPage> {
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id: clientId }, clientWriteScope(caller)] },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(CLIENT_NOT_FOUND);
    const where: Prisma.ClientSubmissionFieldEditWhereInput = { clientId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientSubmissionFieldEdit.findMany({
        where,
        select: {
          id: true,
          fromFields: true,
          toFields: true,
          reason: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientSubmissionFieldEdit.count({ where }),
    ]);
    return {
      items: rows.map(({ createdAt, ...row }) => ({
        ...row,
        createdAt: createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
