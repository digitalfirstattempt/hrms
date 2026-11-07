import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isSupportRequestLive } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { BOOTSTRAP_AGENCY_ID, isPlatformOperator } from '../common/agency.js';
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
  AssignSupportRequestDto,
  ListPlatformSupportRequestsQuery,
  ResolveSupportRequestDto,
  SupportRequestNoteDto,
} from './dto/support-request.dto.js';
import type {
  SupportPerson,
  SupportRequestPage,
  SupportRequestResponse,
} from './dto/support-request.response.js';
import { notifyAgencyOfStep } from './support-notices.js';
import {
  lockSupportRequest,
  SUPPORT_NOT_FOUND,
  SUPPORT_SELECT,
  supportResponse,
} from './support-data.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

const NOT_PLATFORM = 'You do not have permission to do this.';

/** The people a request can be given to: the platform admins (T-1540, D-770), not archived. */
const OPERATORS: Prisma.UserWhereInput = {
  role: 'BOSS',
  agencyId: BOOTSTRAP_AGENCY_ID,
  platformAdmin: true,
  archivedAt: null,
};

/**
 * Platform side of the support desk (T-828, F-095, D-700). It reads and writes across agencies on purpose, so every
 * method starts with `assertPlatform` (a platform admin, `isPlatformOperator`, D-770); anyone else is 403 and no
 * query runs. A step locks the row, checks the locked status, updates and writes one change row in one transaction.
 */
@Injectable()
export class PlatformSupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  /** Newest first; every agency. */
  async list(
    caller: Caller,
    query: ListPlatformSupportRequestsQuery,
  ): Promise<SupportRequestPage> {
    assertPlatform(caller);
    const filters: Prisma.SupportRequestWhereInput[] = [];
    if (query.status) filters.push({ status: query.status });
    if (query.category) filters.push({ category: query.category });
    if (query.agencyId) filters.push({ agencyId: query.agencyId });
    if (query.mine) filters.push({ assignedToId: caller.id });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [{ subject: contains }, { agency: { name: contains } }],
      });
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
      items: rows.map((row) =>
        supportResponse(row, 'platform', isSupportRequestLive(row.status)),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(caller: Caller, id: string): Promise<SupportRequestResponse> {
    assertPlatform(caller);
    return this.read(id);
  }

  /** Who a request can be given to. */
  async operators(caller: Caller): Promise<SupportPerson[]> {
    assertPlatform(caller);
    return this.prisma.user.findMany({
      where: OPERATORS,
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 100,
    });
  }

  /** OPEN to IN_PROGRESS. A request nobody has yet goes to the caller. */
  async start(
    caller: Caller,
    id: string,
    dto: SupportRequestNoteDto,
  ): Promise<SupportRequestResponse> {
    assertPlatform(caller);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockSupportRequest(tx, id);
      if (locked.status !== 'OPEN') {
        throw new ConflictException(
          'Only an open request can be taken into progress.',
        );
      }
      const assignedToId = locked.assignedToId ?? caller.id;
      await tx.supportRequest.update({
        where: { id },
        data: { status: 'IN_PROGRESS', assignedToId },
      });
      await tx.supportRequestChange.create({
        data: {
          requestId: id,
          fromStatus: 'OPEN',
          toStatus: 'IN_PROGRESS',
          fromAssigneeId: locked.assignedToId,
          toAssigneeId: assignedToId,
          note: dto.note ?? null,
          changedById: caller.id,
          byAgency: false,
        },
      });
      await notifyAgencyOfStep(tx, id, 'taken');
    });
    return this.read(id);
  }

  /** Gives a live request to a platform operator, or takes it back with `null`. The status stays. */
  async assign(
    caller: Caller,
    id: string,
    dto: AssignSupportRequestDto,
  ): Promise<SupportRequestResponse> {
    assertPlatform(caller);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockSupportRequest(tx, id);
      if (!isSupportRequestLive(locked.status)) {
        throw new ConflictException('This request is already ended.');
      }
      if (dto.assigneeId === locked.assignedToId) {
        throw new ConflictException(
          dto.assigneeId
            ? 'This request already has this person.'
            : 'Nobody has this request.',
        );
      }
      if (dto.assigneeId) {
        const operator = await tx.user.findFirst({
          where: { AND: [{ id: dto.assigneeId }, OPERATORS] },
          select: { id: true },
        });
        if (!operator) {
          throw new BadRequestException(
            'Choose a person on the platform team.',
          );
        }
      }
      await tx.supportRequest.update({
        where: { id },
        data: { assignedToId: dto.assigneeId },
      });
      await tx.supportRequestChange.create({
        data: {
          requestId: id,
          fromStatus: locked.status,
          toStatus: locked.status,
          fromAssigneeId: locked.assignedToId,
          toAssigneeId: dto.assigneeId,
          note: dto.note ?? null,
          changedById: caller.id,
          byAgency: false,
        },
      });
    });
    return this.read(id);
  }

  /** OPEN or IN_PROGRESS to RESOLVED or CLOSED, with the note the agency reads. Final. */
  async resolve(
    caller: Caller,
    id: string,
    dto: ResolveSupportRequestDto,
  ): Promise<SupportRequestResponse> {
    assertPlatform(caller);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockSupportRequest(tx, id);
      if (!isSupportRequestLive(locked.status)) {
        throw new ConflictException('This request is already ended.');
      }
      await tx.supportRequest.update({
        where: { id },
        data: {
          status: dto.outcome,
          resolutionNote: dto.note,
          resolvedById: caller.id,
          resolvedAt: new Date(),
        },
      });
      await tx.supportRequestChange.create({
        data: {
          requestId: id,
          fromStatus: locked.status,
          toStatus: dto.outcome,
          fromAssigneeId: locked.assignedToId,
          toAssigneeId: locked.assignedToId,
          note: dto.note,
          changedById: caller.id,
          byAgency: false,
        },
      });
      await notifyAgencyOfStep(tx, id, 'ended');
    });
    return this.read(id);
  }

  /** A file from the platform on any agency's live request (T-1542, D-846); not counted against the agency's quota. */
  async addEvidence(
    caller: Caller,
    id: string,
    file: UploadedDocument | undefined,
  ): Promise<SupportRequestResponse> {
    assertPlatform(caller);
    await this.read(id);
    await addSupportEvidence(this.prisma, this.storage, this.limits, id, file, {
      id: caller.id,
      byAgency: false,
    });
    return this.read(id);
  }

  async evidence(
    caller: Caller,
    id: string,
    evidenceId: string,
  ): Promise<StoredFile> {
    assertPlatform(caller);
    await this.read(id);
    return openSupportEvidence(this.prisma, this.storage, id, evidenceId);
  }

  private async read(id: string): Promise<SupportRequestResponse> {
    const row = await this.prisma.supportRequest.findFirst({
      where: { id },
      select: SUPPORT_SELECT,
    });
    if (!row) throw new NotFoundException(SUPPORT_NOT_FOUND);
    return supportResponse(row, 'platform', isSupportRequestLive(row.status));
  }
}

function assertPlatform(caller: Caller): void {
  if (!isPlatformOperator(caller)) throw new ForbiddenException(NOT_PLATFORM);
}
