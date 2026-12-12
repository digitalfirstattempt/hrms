import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { VENDOR_TICKET_KIND_LABEL } from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import { createNotifications } from '../common/create-notifications.js';
import {
  vendorWideCandidateScope,
  vendorPayoutPortalScope,
  vendorTicketPortalScope,
} from '../common/data-scope.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolationOn } from '../common/prisma-errors.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { UploadedDocument } from '../employees/document-file.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListPortalVendorTicketsQuery } from './dto/list-vendor-tickets.query.js';
import type { RaiseVendorTicketDto } from './dto/raise-vendor-ticket.dto.js';
import type {
  PortalTicketPage,
  PortalTicketResponse,
} from './dto/vendor-ticket.response.js';
import {
  addEvidence,
  openEvidence,
  portalTicketResponse,
  TICKET_NOT_FOUND,
  TICKET_SELECT,
} from './ticket-data.js';
import { LimitsService } from '../limits/limits.service.js';

type Vendor = Pick<VendorSession, 'id' | 'agencyId' | 'name' | 'ownerId'>;

/**
 * The signed-in vendor's own tickets (T-884, D-219 to D-221), all through `vendorTicketPortalScope`
 * with the vendor id from the session. A vendor raises a ticket about one of its own candidates or
 * payouts, adds evidence while it is live, and reads the steps and the decision. It cannot change a
 * status. Raising notifies staff in the same transaction.
 */
@Injectable()
export class VendorPortalTicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  async list(
    vendor: Vendor,
    query: ListPortalVendorTicketsQuery,
  ): Promise<PortalTicketPage> {
    const where: Prisma.VendorTicketWhereInput = {
      AND: [
        vendorTicketPortalScope(vendor.id),
        ...(query.status ? [{ status: query.status }] : []),
        ...(query.q
          ? [{ subject: { contains: query.q, mode: 'insensitive' as const } }]
          : []),
      ],
    };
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
      items: rows.map(portalTicketResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(vendor: Vendor, id: string): Promise<PortalTicketResponse> {
    return this.read(vendor, id);
  }

  async raise(
    vendor: Vendor,
    dto: RaiseVendorTicketDto,
  ): Promise<PortalTicketResponse> {
    const reference = await this.reference(vendor, dto);
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        const created = await tx.vendorTicket.create({
          data: {
            vendorId: vendor.id,
            kind: dto.kind,
            ...reference.data,
            subject: dto.subject,
            description: dto.description,
            changes: { create: { fromStatus: null, toStatus: 'OPEN' } },
          },
          select: { id: true, code: true },
        });
        await this.notifyRaised(tx, vendor, dto, created.code, reference.label);
        return created.id;
      });
    } catch (error) {
      // Only the open-ticket index of the referenced row means "already open"; any other P2002 is a real fault.
      if (
        isUniqueViolationOn(
          error,
          dto.kind === 'PAYOUT' ? 'payoutId' : 'candidateId',
        )
      ) {
        throw new ConflictException(
          `There is already an open ticket about this ${dto.kind === 'PAYOUT' ? 'payout' : 'candidate'}.`,
        );
      }
      throw error;
    }
    return this.read(vendor, id);
  }

  async addEvidence(
    vendor: Vendor,
    id: string,
    file: UploadedDocument | undefined,
  ): Promise<PortalTicketResponse> {
    await this.assertOwn(vendor, id);
    await addEvidence(this.prisma, this.storage, this.limits, id, file, null);
    return this.read(vendor, id);
  }

  async evidence(
    vendor: Vendor,
    id: string,
    evidenceId: string,
  ): Promise<StoredFile> {
    await this.assertOwn(vendor, id);
    return openEvidence(this.prisma, this.storage, id, evidenceId);
  }

  private async read(
    vendor: Vendor,
    id: string,
  ): Promise<PortalTicketResponse> {
    const row = await this.prisma.vendorTicket.findFirst({
      where: { AND: [{ id }, vendorTicketPortalScope(vendor.id)] },
      select: TICKET_SELECT,
    });
    if (!row) throw new NotFoundException(TICKET_NOT_FOUND);
    return portalTicketResponse(row);
  }

  private async assertOwn(vendor: Vendor, id: string) {
    const row = await this.prisma.vendorTicket.findFirst({
      where: { AND: [{ id }, vendorTicketPortalScope(vendor.id)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(TICKET_NOT_FOUND);
  }

  /**
   * The one thing the ticket is about, found through the vendor's own scope (404 for another vendor's
   * row, same as a missing one). A SUBMISSION names a candidate and a PAYOUT a payout, never both.
   */
  private async reference(
    vendor: Vendor,
    dto: RaiseVendorTicketDto,
  ): Promise<{
    data: { candidateId: string } | { payoutId: string };
    label: string;
  }> {
    if (dto.kind === 'SUBMISSION') {
      if (!dto.candidateId || dto.payoutId) {
        throw new BadRequestException(
          'Choose the candidate this submission ticket is about.',
        );
      }
      const candidate = await this.prisma.candidate.findFirst({
        where: {
          AND: [
            { id: dto.candidateId },
            vendorWideCandidateScope(vendor.id),
            { archivedAt: null },
          ],
        },
        select: { id: true, name: true },
      });
      if (!candidate) {
        throw new NotFoundException('This candidate was not found.');
      }
      return { data: { candidateId: candidate.id }, label: candidate.name };
    }
    if (!dto.payoutId || dto.candidateId) {
      throw new BadRequestException(
        'Choose the payout this payout ticket is about.',
      );
    }
    const payout = await this.prisma.vendorPayout.findFirst({
      where: {
        AND: [{ id: dto.payoutId }, vendorPayoutPortalScope(vendor.id)],
      },
      select: {
        id: true,
        joining: {
          select: {
            submission: { select: { candidate: { select: { name: true } } } },
          },
        },
      },
    });
    if (!payout) throw new NotFoundException('This payout was not found.');
    return {
      data: { payoutId: payout.id },
      label: payout.joining.submission.candidate.name,
    };
  }

  /**
   * Tells the Owner, the vendor's Manager and, for a payout ticket, Accounts (D-221). A vendor has no
   * notifications of its own: it sees the status and notes in the portal.
   */
  private async notifyRaised(
    tx: Prisma.TransactionClient,
    vendor: Vendor,
    dto: RaiseVendorTicketDto,
    code: number,
    about: string,
  ) {
    const people = await tx.user.findMany({
      where: {
        ...inAgency(vendor),
        archivedAt: null,
        OR: [
          { role: 'BOSS' },
          { id: vendor.ownerId },
          ...(dto.kind === 'PAYOUT' ? [{ role: 'ACCOUNTS' as const }] : []),
        ],
      },
      select: { id: true },
    });
    const kind = VENDOR_TICKET_KIND_LABEL[dto.kind].toLowerCase();
    await createNotifications(
      tx,
      people.map((p) => ({
        userId: p.id,
        kind: 'VENDOR_TICKET_RAISED' as const,
        message: `${vendor.name} raised a ${kind} ticket (VTK-${String(code).padStart(4, '0')}) about ${about}: ${dto.subject}`,
      })),
    );
  }
}
