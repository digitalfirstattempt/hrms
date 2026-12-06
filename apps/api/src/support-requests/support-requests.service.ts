import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isSupportRequestLive } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { supportRequestScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FileStorageService } from '../common/file-storage.service.js';
import type { StoredFile } from '../common/stored-file-download.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { LimitsService } from '../limits/limits.service.js';
import { addSupportEvidence, openSupportEvidence } from './support-evidence.js';

import type {
  ListSupportRequestsQuery,
  RaiseSupportRequestDto,
  SupportRequestNoteDto,
} from './dto/support-request.dto.js';
import type {
  SupportRequestPage,
  SupportRequestResponse,
} from './dto/support-request.response.js';
import { notifyPlatformOfRaise } from './support-notices.js';
import {
  lockSupportRequest,
  SUPPORT_NOT_FOUND,
  SUPPORT_SELECT,
  supportResponse,
  type SupportRow,
} from './support-data.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** One open request at a time per person would be too tight; this stops a runaway client, not a busy agency. */
const MAX_LIVE_PER_AGENCY = 50;

/**
 * Agency side of the support desk (T-828, F-095, D-700). Every read and write goes through `supportRequestScope`
 * (the caller's agency; a Manager or Accounts person only their own); a request outside it is 404. The agency is
 * set from the session, never from the body. A step locks the row, moves the status with a check on the locked
 * value and writes one `support_request_changes` row in the same transaction.
 */
@Injectable()
export class SupportRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  /** Newest first. */
  async list(
    caller: Caller,
    query: ListSupportRequestsQuery,
  ): Promise<SupportRequestPage> {
    const filters: Prisma.SupportRequestWhereInput[] = [
      supportRequestScope(caller),
    ];
    if (query.status) filters.push({ status: query.status });
    if (query.category) filters.push({ category: query.category });
    if (query.q) {
      filters.push({ subject: { contains: query.q, mode: 'insensitive' } });
    }
    const where: Prisma.SupportRequestWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.supportRequest.findMany({
            where,
            select: SUPPORT_SELECT,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.supportRequest.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map((row) => this.respond(caller, row)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(caller: Caller, id: string): Promise<SupportRequestResponse> {
    return this.read(caller, id);
  }

  async raise(
    caller: Caller,
    dto: RaiseSupportRequestDto,
  ): Promise<SupportRequestResponse> {
    const id = await this.prisma.$transaction(async (tx) => {
      // The limit is counted and written under one lock on the agency row, so parallel raises cannot all pass it.
      await tx.$queryRaw`SELECT "id" FROM "agencies" WHERE "id" = ${caller.agencyId} FOR UPDATE`;
      const live = await tx.supportRequest.count({
        where: {
          agencyId: caller.agencyId,
          status: { in: ['OPEN', 'IN_PROGRESS'] },
        },
      });
      if (live >= MAX_LIVE_PER_AGENCY) {
        throw new ConflictException(
          'There are too many open requests. Wait for some to be answered.',
        );
      }
      const created = await tx.supportRequest.create({
        data: {
          agencyId: caller.agencyId,
          raisedById: caller.id,
          category: dto.category,
          subject: dto.subject,
          description: dto.description,
        },
        select: { id: true },
      });
      await tx.supportRequestChange.create({
        data: {
          requestId: created.id,
          fromStatus: null,
          toStatus: 'OPEN',
          changedById: caller.id,
          byAgency: true,
        },
      });
      await notifyPlatformOfRaise(tx, created.id);
      return created.id;
    });
    return this.read(caller, id);
  }

  /** OPEN or IN_PROGRESS to CLOSED, by the agency. The Owner may withdraw any of the agency's, others their own. */
  async withdraw(
    caller: Caller,
    id: string,
    dto: SupportRequestNoteDto,
  ): Promise<SupportRequestResponse> {
    await this.assertVisible(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockSupportRequest(tx, id);
      await this.assertVisible(caller, id, tx);
      if (!isSupportRequestLive(locked.status)) {
        throw new ConflictException('This request is already closed.');
      }
      const note = dto.note ?? 'Withdrawn by the agency.';
      await tx.supportRequest.update({
        where: { id },
        data: {
          status: 'CLOSED',
          resolutionNote: note,
          resolvedById: caller.id,
          resolvedAt: new Date(),
        },
      });
      await tx.supportRequestChange.create({
        data: {
          requestId: id,
          fromStatus: locked.status,
          toStatus: 'CLOSED',
          fromAssigneeId: locked.assignedToId,
          toAssigneeId: locked.assignedToId,
          note,
          changedById: caller.id,
          byAgency: true,
        },
      });
    });
    return this.read(caller, id);
  }

  /** A file from the agency on a live request it may see (T-1542, D-846); counted against its storage quota. */
  async addEvidence(
    caller: Caller,
    id: string,
    file: UploadedDocument | undefined,
  ): Promise<SupportRequestResponse> {
    await this.assertVisible(caller, id);
    await addSupportEvidence(this.prisma, this.storage, this.limits, id, file, {
      id: caller.id,
      byAgency: true,
    });
    return this.read(caller, id);
  }

  async evidence(
    caller: Caller,
    id: string,
    evidenceId: string,
  ): Promise<StoredFile> {
    await this.assertVisible(caller, id);
    return openSupportEvidence(this.prisma, this.storage, id, evidenceId);
  }

  private respond(caller: Caller, row: SupportRow): SupportRequestResponse {
    const mine = row.raisedBy.id === caller.id;
    const mayWithdraw = caller.role === 'BOSS' || mine;
    return supportResponse(
      row,
      'agency',
      mayWithdraw && isSupportRequestLive(row.status),
    );
  }

  private async read(
    caller: Caller,
    id: string,
  ): Promise<SupportRequestResponse> {
    const row = await this.prisma.supportRequest.findFirst({
      where: { AND: [{ id }, supportRequestScope(caller)] },
      select: SUPPORT_SELECT,
    });
    if (!row) throw new NotFoundException(SUPPORT_NOT_FOUND);
    return this.respond(caller, row);
  }

  private async assertVisible(
    caller: Caller,
    id: string,
    db: Pick<Prisma.TransactionClient, 'supportRequest'> = this.prisma,
  ) {
    const row = await db.supportRequest.findFirst({
      where: { AND: [{ id }, supportRequestScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(SUPPORT_NOT_FOUND);
  }
}
