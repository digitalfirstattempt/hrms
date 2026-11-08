import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  fromDbDate,
  indiaDay,
  isRealDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertPayoutTerms } from '../vendor-payouts/payout-terms.js';
import type {
  CreateVendorAgreementDto,
  VoidVendorAgreementDto,
} from './dto/vendor-agreement.dto.js';
import type {
  AgreementState,
  VendorAgreementVersionPage,
  VendorAgreementVersionResponse,
} from './dto/vendor-agreement-version.response.js';
import { findVendorInScope, VENDOR_NOT_FOUND } from './vendor-access.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

const AGREEMENT_NOT_FOUND = 'This agreement version was not found.';
const NOT_AFTER_LATEST =
  'The start day must be after the start day of the latest version';
const RACE =
  'This vendor agreement was just changed by someone else. Refresh and try again.';
const ALREADY_VOIDED = 'This version is already voided.';
const STARTED =
  'Only a version that has not started yet can be voided. Add a new version to change the terms.';
const HAS_PAYOUTS =
  'A payout was raised under this version, so it cannot be voided.';

const VERSION_SELECT = {
  id: true,
  version: true,
  effectiveFrom: true,
  payoutKind: true,
  payoutBasisPoints: true,
  payoutFlatPaise: true,
  payoutDays: true,
  replacementDays: true,
  requireClientPaid: true,
  minSeatDays: true,
  note: true,
  createdAt: true,
  createdBy: { select: PERSON_SELECT },
  voidedAt: true,
  voidedBy: { select: PERSON_SELECT },
  voidReason: true,
  pdfFileName: true,
  pdfSizeBytes: true,
  pdfUploadedAt: true,
  _count: { select: { payouts: true } },
} satisfies Prisma.VendorCommercialAgreementSelect;

type Row = Prisma.VendorCommercialAgreementGetPayload<{
  select: typeof VERSION_SELECT;
}>;

function toResponse(
  row: Row,
  today: string,
  inForceId: string | null,
): VendorAgreementVersionResponse {
  const {
    effectiveFrom,
    voidedAt,
    createdAt,
    _count,
    pdfFileName,
    pdfSizeBytes,
    pdfUploadedAt,
    ...fields
  } = row;
  const from = fromDbDate(effectiveFrom);
  let state: AgreementState;
  if (voidedAt) state = 'VOIDED';
  else if (row.id === inForceId) state = 'IN_FORCE';
  else if (from > today) state = 'UPCOMING';
  else state = 'SUPERSEDED';
  return {
    ...fields,
    effectiveFrom: from,
    state,
    createdAt: createdAt.toISOString(),
    voidedAt: voidedAt?.toISOString() ?? null,
    pdf:
      pdfFileName && pdfSizeBytes !== null && pdfUploadedAt
        ? {
            fileName: pdfFileName,
            sizeBytes: pdfSizeBytes,
            uploadedAt: pdfUploadedAt.toISOString(),
          }
        : null,
    canVoid: !voidedAt && from > today && _count.payouts === 0,
  };
}

/**
 * A vendor's commercial agreement (T-847, F-114, D-330, D-331): versions of the commission and payout terms, each
 * from its own start day. A version is never edited: new terms are a new version, and one that has not started and
 * has no payout can be voided. `commercial-terms.ts` picks the version a placement is paid under; payout raising, the
 * forecast and the payout list read it. Owner and Manager write (the Manager through `vendorScope`), Accounts reads.
 * Every create and void writes a `vendor_agreement_events` row in the same transaction.
 */
@Injectable()
export class VendorCommercialService {
  constructor(private readonly prisma: PrismaService) {}

  /** The vendor's versions, latest first, voided ones included, for a vendor in the caller's scope. */
  async list(
    caller: Caller,
    vendorId: string,
    query: PaginationQuery,
  ): Promise<VendorAgreementVersionPage> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    const today = indiaDay(new Date());
    const where = { vendorId };
    const [rows, total, inForce] = await this.prisma.$transaction(
      [
        this.prisma.vendorCommercialAgreement.findMany({
          where,
          select: VERSION_SELECT,
          orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
          ...pageArgs(query),
        }),
        this.prisma.vendorCommercialAgreement.count({ where }),
        this.prisma.vendorCommercialAgreement.findFirst({
          where: {
            vendorId,
            voidedAt: null,
            effectiveFrom: { lte: toDbDate(today) },
          },
          select: { id: true },
          orderBy: { effectiveFrom: 'desc' },
        }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: rows.map((row) => toResponse(row, today, inForce?.id ?? null)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Adds the next version. The vendor row is locked so two writers cannot take the same number or start day. */
  async create(
    caller: Caller,
    vendorId: string,
    dto: CreateVendorAgreementDto,
  ): Promise<VendorAgreementVersionResponse> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, true);
    if (!isRealDay(dto.effectiveFrom)) {
      throw new BadRequestException({
        statusCode: 400,
        message: ['Enter a real start day.'],
        error: 'Bad Request',
        fields: { effectiveFrom: ['Enter a real start day.'] },
      });
    }
    assertPayoutTerms({
      payoutKind: dto.payoutKind,
      payoutBasisPoints: dto.payoutBasisPoints ?? null,
      payoutFlatPaise: dto.payoutFlatPaise ?? null,
      payoutDays: dto.payoutDays,
    });
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await this.lockVendor(tx, vendorId);
        const latest = await tx.vendorCommercialAgreement.findFirst({
          where: { vendorId, voidedAt: null },
          select: { effectiveFrom: true },
          orderBy: { effectiveFrom: 'desc' },
        });
        if (latest && dto.effectiveFrom <= fromDbDate(latest.effectiveFrom)) {
          const fields = {
            effectiveFrom: [
              `${NOT_AFTER_LATEST} (${sentenceDay(fromDbDate(latest.effectiveFrom))}).`,
            ],
          };
          throw new BadRequestException({
            statusCode: 400,
            message: fields.effectiveFrom,
            error: 'Bad Request',
            fields,
          });
        }
        const last = await tx.vendorCommercialAgreement.aggregate({
          where: { vendorId },
          _max: { version: true },
        });
        const created = await tx.vendorCommercialAgreement.create({
          data: {
            vendorId,
            version: (last._max.version ?? 0) + 1,
            effectiveFrom: toDbDate(dto.effectiveFrom),
            payoutKind: dto.payoutKind,
            payoutBasisPoints: dto.payoutBasisPoints ?? null,
            payoutFlatPaise: dto.payoutFlatPaise ?? null,
            payoutDays: dto.payoutDays,
            replacementDays: dto.replacementDays ?? null,
            requireClientPaid: dto.requireClientPaid ?? true,
            minSeatDays: dto.minSeatDays ?? null,
            note: dto.note ?? null,
            createdById: caller.id,
            events: { create: { kind: 'CREATED', byId: caller.id } },
          },
          select: { id: true },
        });
        return created.id;
      });
      return await this.readOne(vendorId, id);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(RACE);
      throw error;
    }
  }

  /** Withdraws a version that has not started and has no payout under it. */
  async void(
    caller: Caller,
    vendorId: string,
    agreementId: string,
    dto: VoidVendorAgreementDto,
  ): Promise<VendorAgreementVersionResponse> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, true);
    const today = indiaDay(new Date());
    await this.prisma.$transaction(async (tx) => {
      await this.lockVendor(tx, vendorId);
      const current = await tx.vendorCommercialAgreement.findFirst({
        where: { id: agreementId, vendorId },
        select: {
          voidedAt: true,
          effectiveFrom: true,
          _count: { select: { payouts: true } },
        },
      });
      if (!current) throw new NotFoundException(AGREEMENT_NOT_FOUND);
      if (current.voidedAt) throw new ConflictException(ALREADY_VOIDED);
      if (fromDbDate(current.effectiveFrom) <= today) {
        throw new ConflictException(STARTED);
      }
      if (current._count.payouts > 0) throw new ConflictException(HAS_PAYOUTS);
      const { count } = await tx.vendorCommercialAgreement.updateMany({
        where: { id: agreementId, voidedAt: null },
        data: {
          voidedAt: new Date(),
          voidedById: caller.id,
          voidReason: dto.reason,
        },
      });
      if (count === 0) throw new ConflictException(RACE);
      await tx.vendorAgreementEvent.create({
        data: {
          agreementId,
          kind: 'VOIDED',
          byId: caller.id,
          note: dto.reason,
        },
      });
    });
    return this.readOne(vendorId, agreementId);
  }

  private async lockVendor(tx: Tx, vendorId: string): Promise<void> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "vendors" WHERE "id" = ${vendorId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException(VENDOR_NOT_FOUND);
  }

  private async readOne(
    vendorId: string,
    id: string,
  ): Promise<VendorAgreementVersionResponse> {
    const today = indiaDay(new Date());
    const [row, inForce] = await this.prisma.$transaction([
      this.prisma.vendorCommercialAgreement.findFirstOrThrow({
        where: { id, vendorId },
        select: VERSION_SELECT,
      }),
      this.prisma.vendorCommercialAgreement.findFirst({
        where: {
          vendorId,
          voidedAt: null,
          effectiveFrom: { lte: toDbDate(today) },
        },
        select: { id: true },
        orderBy: { effectiveFrom: 'desc' },
      }),
    ]);
    return toResponse(row, today, inForce?.id ?? null);
  }
}
