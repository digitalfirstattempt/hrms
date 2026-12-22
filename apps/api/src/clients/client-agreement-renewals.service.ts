import { canSeeClientFee, type AgreementRenewalStatus } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { UploadedResume } from '../candidates/resume-file.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { clientAgreementScope } from '../common/data-scope.js';
import {
  daysBetween,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { agreementExpiry } from './agreement-expiry.js';
import { contractsToRenew, type ContractToRenew } from './contract-worklist.js';
import { assertContractOrder } from './contract-expiry.js';
import {
  AGREEMENT_SELECT,
  ClientAgreementsService,
} from './client-agreements.service.js';
import type {
  ListAgreementRenewalsQuery,
  MarkAgreementRenewalDto,
  RenewClientAgreementDto,
} from './dto/agreement-renewal.dto.js';
import type {
  AgreementRenewalChangePage,
  AgreementRenewalPage,
} from './dto/agreement-renewal.response.js';
import type { ClientAgreementResponse } from './dto/client-agreement.response.js';
import { lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const AGREEMENT_NOT_FOUND = 'This agreement was not found.';
const NEXT_EXPIRY_NOT_LATER =
  'The new expiry date must be after the current expiry date.';
const EXPIRY_BEFORE_START =
  'The expiry date cannot be before the effective date.';

/**
 * Agreement renewal (T-908, F-175, D-364). The worklist (`contractsToRenew`, T-2507) lists agreements still
 * to decide that end within the Owner's `clients.contractAlertDays` or already ended, and clients whose own contract date
 * ends in that window with no agreement to answer for it, the same rows as the dashboard counts. **Renewing
 * is the T-832 upload**: `ClientAgreementsService.addVersion` adds the next PDF version and, in
 * the same transaction under the client lock, the new dates, `renewalStatus = RENEWED` and a
 * `client_agreement_renewal_changes` row. "Not renewing" and "lapsed" are decisions with a reason
 * and the same audit row. Reads follow `clientAgreementScope`; writes are Owner and Manager (route
 * rule) on an active agreement of an active client in scope, out of scope is 404.
 */
@Injectable()
export class ClientAgreementRenewalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly agreements: ClientAgreementsService,
    private readonly settings: AppSettingsService,
  ) {}

  async list(
    caller: Caller,
    query: ListAgreementRenewalsQuery,
  ): Promise<AgreementRenewalPage> {
    const today = indiaDay(new Date());
    const windowDays = await this.settings.get(
      'clients.contractAlertDays',
      caller.agencyId,
    );
    const view = query.view ?? 'OPEN';
    const { items, total } =
      view === 'OPEN'
        ? await contractsToRenew(
            this.prisma,
            caller,
            {
              today,
              alertDays: windowDays,
              clientId: query.clientId,
              q: query.q,
            },
            query,
          )
        : await this.decided(caller, query, view, today);
    const ids = items.flatMap((row) =>
      row.agreement ? [row.agreement.id] : [],
    );
    const rows = await this.prisma.clientAgreement.findMany({
      where: { AND: [clientAgreementScope(caller), { id: { in: ids } }] },
      select: AGREEMENT_SELECT,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      items: items.map(({ client, agreement, endsOn, daysLeft }) => {
        const row = agreement ? byId.get(agreement.id) : undefined;
        return {
          client,
          endsOn,
          daysLeft,
          agreement: row
            ? this.agreements.toResponse(
                row,
                today,
                windowDays,
                canSeeClientFee(caller.role),
              )
            : null,
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
      withinDays: windowDays,
    };
  }

  /** One page of the agreements with a decision (`view`), whatever their end day. */
  private async decided(
    caller: Caller,
    query: ListAgreementRenewalsQuery,
    view: AgreementRenewalStatus,
    today: string,
  ): Promise<{
    items: (Omit<ContractToRenew, 'endsOn' | 'daysLeft'> & {
      endsOn: string | null;
      daysLeft: number | null;
    })[];
    total: number;
  }> {
    const filters: Prisma.ClientAgreementWhereInput[] = [
      clientAgreementScope(caller),
      { archivedAt: null, renewalStatus: view },
    ];
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.q) {
      filters.push({
        OR: [
          { title: { contains: query.q, mode: 'insensitive' } },
          { client: { name: { contains: query.q, mode: 'insensitive' } } },
        ],
      });
    }
    const where: Prisma.ClientAgreementWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientAgreement.findMany({
        where,
        select: {
          id: true,
          title: true,
          expiresOn: true,
          client: { select: { id: true, code: true, name: true } },
        },
        orderBy: [{ expiresOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientAgreement.count({ where }),
    ]);
    return {
      items: rows.map(({ id, title, expiresOn, client }) => {
        const endsOn = fromDbDate(expiresOn);
        return {
          client,
          agreement: { id, title },
          endsOn,
          daysLeft: endsOn === null ? null : daysBetween(today, endsOn),
        };
      }),
      total,
    };
  }

  async renew(
    caller: Caller,
    clientId: string,
    id: string,
    file: UploadedResume | undefined,
    dto: RenewClientAgreementDto,
  ): Promise<ClientAgreementResponse> {
    await this.agreements.addVersion(
      caller,
      clientId,
      id,
      file,
      async (tx, { version, before }) => {
        if (before.status === 'TERMINATED') {
          throw new ConflictException(
            'A terminated agreement cannot be renewed.',
          );
        }
        const previous = fromDbDate(before.expiresOn);
        if (previous !== null && dto.expiresOn <= previous) {
          throw new BadRequestException(NEXT_EXPIRY_NOT_LATER);
        }
        const effectiveOn = dto.effectiveOn ?? fromDbDate(before.effectiveOn);
        if (dto.expiresOn < effectiveOn) {
          throw new BadRequestException(EXPIRY_BEFORE_START);
        }
        await tx.clientAgreement.update({
          where: { id },
          data: {
            effectiveOn: toDbDate(effectiveOn),
            expiresOn: toDbDate(dto.expiresOn),
            renewalStatus: 'RENEWED',
          },
        });
        await tx.clientAgreementRenewalChange.create({
          data: {
            agreementId: id,
            fromStatus: before.renewalStatus,
            toStatus: 'RENEWED',
            previousExpiresOn: before.expiresOn,
            newExpiresOn: toDbDate(dto.expiresOn),
            previousEffectiveOn: before.effectiveOn,
            newEffectiveOn: toDbDate(effectiveOn),
            versionNumber: version,
            note: dto.note ?? null,
            changedById: caller.id,
          },
        });
        if (dto.alsoMoveClientContractEnd) {
          await this.moveClientContractEnd(tx, caller, clientId, dto.expiresOn);
        }
      },
    );
    return this.agreements.respondTo(caller, clientId, id);
  }

  /**
   * Sets the client's own contract end date (T-773) to the renewal's new expiry, in the renewal's
   * transaction under the client lock, with its `client_changes` row (T-1122, D-640). A client already
   * ending that day writes nothing; an end before the client's contract start is a 400 and rolls the
   * renewal back.
   */
  private async moveClientContractEnd(
    tx: Prisma.TransactionClient,
    caller: Caller,
    clientId: string,
    endsOn: string,
  ): Promise<void> {
    const client = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      select: {
        managerId: true,
        status: true,
        contractStartsOn: true,
        contractEndsOn: true,
      },
    });
    assertContractOrder(fromDbDate(client.contractStartsOn), endsOn);
    if (fromDbDate(client.contractEndsOn) === endsOn) return;
    await tx.client.update({
      where: { id: clientId },
      data: { contractEndsOn: toDbDate(endsOn) },
    });
    await tx.clientChange.create({
      data: {
        clientId,
        fromManagerId: client.managerId,
        toManagerId: client.managerId,
        fromStatus: client.status,
        toStatus: client.status,
        fromContractStartsOn: client.contractStartsOn,
        toContractStartsOn: client.contractStartsOn,
        fromContractEndsOn: client.contractEndsOn,
        toContractEndsOn: toDbDate(endsOn),
        changedById: caller.id,
      },
    });
  }

  async mark(
    caller: Caller,
    clientId: string,
    id: string,
    dto: MarkAgreementRenewalDto,
  ): Promise<ClientAgreementResponse> {
    const today = indiaDay(new Date());
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      const current = await tx.clientAgreement.findFirst({
        where: {
          AND: [
            { id, clientId, archivedAt: null },
            { client: { archivedAt: null } },
            clientAgreementScope(caller),
          ],
        },
        select: {
          status: true,
          expiresOn: true,
          renewalStatus: true,
        },
      });
      if (!current) throw new NotFoundException(AGREEMENT_NOT_FOUND);
      if (current.status === 'TERMINATED') {
        throw new ConflictException(
          'A terminated agreement has nothing left to renew.',
        );
      }
      if (current.renewalStatus === dto.status) {
        throw new ConflictException('The agreement is already marked so.');
      }
      if (
        dto.status === 'LAPSED' &&
        agreementExpiry(current, today, 0).state !== 'EXPIRED'
      ) {
        throw new ConflictException(
          'Only an agreement past its expiry date can be marked lapsed.',
        );
      }
      const { count } = await tx.clientAgreement.updateMany({
        where: { id, renewalStatus: current.renewalStatus },
        data: { renewalStatus: dto.status },
      });
      if (count === 0) {
        throw new ConflictException(
          'The renewal was changed by someone else. Reload and try again.',
        );
      }
      await tx.clientAgreementRenewalChange.create({
        data: {
          agreementId: id,
          fromStatus: current.renewalStatus,
          toStatus: dto.status,
          previousExpiresOn: current.expiresOn,
          note: dto.note,
          changedById: caller.id,
        },
      });
    });
    return this.agreements.respondTo(caller, clientId, id);
  }

  async changes(
    caller: Caller,
    clientId: string,
    id: string,
    query: PaginationQuery,
  ): Promise<AgreementRenewalChangePage> {
    const found = await this.prisma.clientAgreement.findFirst({
      where: { AND: [{ id, clientId }, clientAgreementScope(caller)] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(AGREEMENT_NOT_FOUND);
    const where: Prisma.ClientAgreementRenewalChangeWhereInput = {
      agreementId: id,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientAgreementRenewalChange.findMany({
        where,
        select: {
          id: true,
          fromStatus: true,
          toStatus: true,
          previousExpiresOn: true,
          newExpiresOn: true,
          previousEffectiveOn: true,
          newEffectiveOn: true,
          versionNumber: true,
          note: true,
          createdAt: true,
          changedBy: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientAgreementRenewalChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...r,
        previousExpiresOn: fromDbDate(r.previousExpiresOn),
        newExpiresOn: fromDbDate(r.newExpiresOn),
        previousEffectiveOn: fromDbDate(r.previousEffectiveOn),
        newEffectiveOn: fromDbDate(r.newEffectiveOn),
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
