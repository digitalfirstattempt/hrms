import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { canWorkVendorTickets } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorTicketScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { FileStorageService } from '../common/file-storage.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorTicketsQuery } from './dto/list-vendor-tickets.query.js';
import type {
  ResolveVendorTicketDto,
  ReviewVendorTicketDto,
} from './dto/vendor-ticket-step.dto.js';
import type {
  VendorTicketPage,
  VendorTicketResponse,
} from './dto/vendor-ticket.response.js';
import {
  addEvidence,
  lockTicket,
  openEvidence,
  staffTicketResponse,
  TICKET_NOT_FOUND,
  TICKET_SELECT,
} from './ticket-data.js';
import { LimitsService } from '../limits/limits.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/**
 * Staff side of the vendor ticket desk (T-884, F-151, D-219 to D-221). Every read and write goes
 * through `vendorTicketScope`; a ticket outside it is 404. A step (review, decision) locks the
 * ticket row, moves the status with a guarded update and writes one `vendor_ticket_changes` row in
 * the same transaction. A decided ticket is final.
 */
@Injectable()
export class VendorTicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  /** Newest first. */
  async list(
    caller: Caller,
    query: ListVendorTicketsQuery,
  ): Promise<VendorTicketPage> {
    const filters: Prisma.VendorTicketWhereInput[] = [
      vendorTicketScope(caller),
    ];
    if (query.status) filters.push({ status: query.status });
    if (query.kind) filters.push({ kind: query.kind });
    if (query.vendorId) filters.push({ vendorId: query.vendorId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { subject: contains },
          { vendor: { name: contains } },
          { candidate: { name: contains } },
        ],
      });
    }
    const where: Prisma.VendorTicketWhereInput = { AND: filters };
    const mayAct = canWorkVendorTickets(caller.role);
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.vendorTicket.findMany({
            where,
            select: TICKET_SELECT,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.vendorTicket.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map((row) => staffTicketResponse(row, mayAct)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(caller: Caller, id: string): Promise<VendorTicketResponse> {
    return this.read(caller, id);
  }

  /** OPEN to IN_REVIEW. The note, if any, is for the vendor. */
  async review(
    caller: Caller,
    id: string,
    dto: ReviewVendorTicketDto,
  ): Promise<VendorTicketResponse> {
    await this.assertVisible(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const status = await lockTicket(tx, id);
      await this.assertStillVisible(tx, caller, id);
      if (status !== 'OPEN') {
        throw new ConflictException(
          'Only an open ticket can be taken into review.',
        );
      }
      await tx.vendorTicket.update({
        where: { id },
        data: { status: 'IN_REVIEW' },
      });
      await tx.vendorTicketChange.create({
        data: {
          ticketId: id,
          fromStatus: 'OPEN',
          toStatus: 'IN_REVIEW',
          note: dto.note ?? null,
          changedById: caller.id,
        },
      });
    });
    return this.read(caller, id);
  }

  /** OPEN or IN_REVIEW to RESOLVED or REJECTED, with the note the vendor reads. */
  async resolve(
    caller: Caller,
    id: string,
    dto: ResolveVendorTicketDto,
  ): Promise<VendorTicketResponse> {
    await this.assertVisible(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const status = await lockTicket(tx, id);
      await this.assertStillVisible(tx, caller, id);
      if (status !== 'OPEN' && status !== 'IN_REVIEW') {
        throw new ConflictException('This ticket is already decided.');
      }
      await tx.vendorTicket.update({
        where: { id },
        data: {
          status: dto.outcome,
          resolutionNote: dto.note,
          resolvedById: caller.id,
          resolvedAt: new Date(),
        },
      });
      await tx.vendorTicketChange.create({
        data: {
          ticketId: id,
          fromStatus: status,
          toStatus: dto.outcome,
          note: dto.note,
          changedById: caller.id,
        },
      });
    });
    return this.read(caller, id);
  }

  async addEvidence(
    caller: Caller,
    id: string,
    file: UploadedDocument | undefined,
  ): Promise<VendorTicketResponse> {
    await this.assertVisible(caller, id);
    await addEvidence(
      this.prisma,
      this.storage,
      this.limits,
      id,
      file,
      caller.id,
    );
    return this.read(caller, id);
  }

  async evidence(
    caller: Caller,
    id: string,
    evidenceId: string,
  ): Promise<StoredFile> {
    await this.assertVisible(caller, id);
    return openEvidence(this.prisma, this.storage, id, evidenceId);
  }

  private async read(
    caller: Caller,
    id: string,
  ): Promise<VendorTicketResponse> {
    const row = await this.prisma.vendorTicket.findFirst({
      where: { AND: [{ id }, vendorTicketScope(caller)] },
      select: TICKET_SELECT,
    });
    if (!row) throw new NotFoundException(TICKET_NOT_FOUND);
    return staffTicketResponse(row, canWorkVendorTickets(caller.role));
  }

  private async assertVisible(
    caller: Caller,
    id: string,
    db: Pick<Prisma.TransactionClient, 'vendorTicket'> = this.prisma,
  ) {
    const row = await db.vendorTicket.findFirst({
      where: { AND: [{ id }, vendorTicketScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(TICKET_NOT_FOUND);
  }

  /** The scope check before the lock may be stale: the vendor can have moved to another manager since. */
  private assertStillVisible(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
  ) {
    return this.assertVisible(caller, id, tx);
  }
}
