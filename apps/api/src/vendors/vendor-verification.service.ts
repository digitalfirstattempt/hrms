import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  missingStepFields,
  VENDOR_IDENTITY_FIELD_LABEL,
  VENDOR_AGREEMENT_REQUIRED,
  VENDOR_DOC_REQUEST_OPEN_STATUSES,
  VENDOR_NOT_APPROVED_MESSAGE,
  VENDOR_VERIFICATION_STEPS,
  VENDOR_VERIFICATION_STEP_LABEL,
  type VendorStepStatus,
  type VendorType,
  type VendorVerificationStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  DecideVendorStepDto,
  VendorVerificationReasonDto,
} from './dto/vendor-verification.dto.js';
import type {
  VendorVerificationEventPage,
  VendorVerificationResponse,
} from './dto/vendor-verification.response.js';
import { findVendorInScope, VENDOR_NOT_FOUND } from './vendor-access.js';
import { vendorAgreementStatus } from './vendor-agreement-gate.js';
import { VendorIdentityService } from './vendor-identity.service.js';
import { notifyVendorReview } from './vendor-onboarding-notices.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

const DECIDED =
  'The review of this vendor is already decided. Reopen it first.';
const NOT_DECIDED = 'Only an approved or rejected vendor can be reopened.';
const NOT_SUBMITTED =
  'This vendor has not submitted for approval yet. It can be reviewed once it does.';
const MOVED = 'The review of this vendor changed. Reload and try again.';
const NOTE_NEEDED = 'Enter a note that says why the step failed.';
const NOT_ALL_VERIFIED = 'Verify every step before you approve this vendor.';
const OPEN_REQUESTS =
  'Accept or cancel every open document request before you approve this vendor.';

type ApprovalDb = Pick<
  Tx,
  | 'vendorVerificationStep'
  | 'vendorDocumentRequest'
  | 'vendorAgreementTerm'
  | 'vendorAgreementAcceptance'
>;

const IN_REVIEW: readonly VendorVerificationStatus[] = [
  'PENDING_REVIEW',
  'IN_VERIFICATION',
];

/**
 * The vendor's review state, read under the `FOR UPDATE` lock of a write. A vendor that has not submitted for approval
 * (T-2067, D-2290) is out of staff review: every staff step on it is 409.
 */
async function lockVendor(tx: Tx, vendorId: string) {
  const [row] = await tx.$queryRaw<
    { verificationStatus: VendorVerificationStatus; vendorType: VendorType }[]
  >`SELECT "verificationStatus", "vendorType" FROM "vendors"
    WHERE "id" = ${vendorId} AND "archivedAt" IS NULL FOR UPDATE`;
  if (!row) throw new NotFoundException(VENDOR_NOT_FOUND);
  if (row.verificationStatus === 'NOT_SUBMITTED') {
    throw new ConflictException(NOT_SUBMITTED);
  }
  return row;
}

/**
 * Throws 409 unless the vendor's review is approved (T-846, D-295). The one gate: sharing a job with a vendor and a
 * vendor's submission to one call it; never read `verificationStatus` another way.
 */
export async function assertVendorApproved(
  db: Pick<Prisma.TransactionClient, 'vendor'>,
  vendorId: string,
): Promise<void> {
  const vendor = await db.vendor.findUnique({
    where: { id: vendorId },
    select: { verificationStatus: true },
  });
  if (vendor?.verificationStatus !== 'APPROVED') {
    throw new ConflictException(VENDOR_NOT_APPROVED_MESSAGE);
  }
}

/**
 * The onboarding review of a vendor (T-846, F-113, D-295): submitted and pending, three steps decided by staff,
 * then approved or rejected, every move logged with who and why. Writers are the Owner and a Manager through
 * `vendorScope`; the controller's `@Roles` gates the role. Every write locks the vendor row and checks the status
 * it read, so two reviewers cannot both decide.
 */
@Injectable()
export class VendorVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: VendorIdentityService,
  ) {}

  async read(
    caller: Caller,
    vendorId: string,
  ): Promise<VendorVerificationResponse> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    return this.view(this.prisma, vendorId);
  }

  async events(
    caller: Caller,
    vendorId: string,
    query: PaginationQuery,
  ): Promise<VendorVerificationEventPage> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorVerificationEvent.findMany({
        where: { vendorId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
        select: {
          id: true,
          kind: true,
          step: true,
          fromStatus: true,
          toStatus: true,
          reason: true,
          createdAt: true,
          actor: { select: PERSON_SELECT },
        },
      }),
      this.prisma.vendorVerificationEvent.count({ where: { vendorId } }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Verifies or fails one step. The first decision moves a pending vendor to In verification. */
  async decide(
    caller: Caller,
    vendorId: string,
    dto: DecideVendorStepDto,
  ): Promise<VendorVerificationResponse> {
    if (dto.result === 'FAILED' && !dto.note) {
      throw new BadRequestException(NOTE_NEEDED);
    }
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, true);
    return this.prisma.$transaction(async (tx) => {
      const vendor = await lockVendor(tx, vendorId);
      if (!IN_REVIEW.includes(vendor.verificationStatus)) {
        throw new ConflictException(DECIDED);
      }
      if (dto.result === 'VERIFIED') {
        const missing = missingStepFields(
          vendor.vendorType,
          dto.step,
          await this.identity.filled(tx, vendorId),
        );
        if (missing.length > 0) {
          throw new BadRequestException(
            `Add ${missing.map((f) => VENDOR_IDENTITY_FIELD_LABEL[f]).join(', ')} before you verify ${VENDOR_VERIFICATION_STEP_LABEL[dto.step].toLowerCase()}.`,
          );
        }
      }
      if (vendor.verificationStatus === 'PENDING_REVIEW') {
        await tx.vendor.update({
          where: { id: vendorId },
          data: { verificationStatus: 'IN_VERIFICATION' },
        });
        await tx.vendorVerificationEvent.create({
          data: {
            vendorId,
            kind: 'STARTED',
            fromStatus: 'PENDING_REVIEW',
            toStatus: 'IN_VERIFICATION',
            actorId: caller.id,
          },
        });
      }
      const fields = {
        status: dto.result,
        note: dto.note ?? null,
        decidedById: caller.id,
        decidedAt: new Date(),
      };
      await tx.vendorVerificationStep.upsert({
        where: { vendorId_step: { vendorId, step: dto.step } },
        create: { vendorId, step: dto.step, ...fields },
        update: fields,
      });
      await tx.vendorVerificationEvent.create({
        data: {
          vendorId,
          kind: dto.result === 'VERIFIED' ? 'STEP_VERIFIED' : 'STEP_FAILED',
          step: dto.step,
          reason: dto.note ?? null,
          actorId: caller.id,
        },
      });
      return this.view(tx, vendorId);
    });
  }

  /** Approves a vendor whose three steps are all verified. */
  approve(
    caller: Caller,
    vendorId: string,
    note: string | null,
  ): Promise<VendorVerificationResponse> {
    return this.move(caller, vendorId, 'APPROVED', note, async (tx, vendor) => {
      if (!IN_REVIEW.includes(vendor.verificationStatus)) {
        throw new ConflictException(DECIDED);
      }
      // The vendor row is locked here, and creating a document request takes the same lock (T-877, D-334).
      const blocker = await this.approvalBlocker(tx, vendorId);
      if (blocker) throw new ConflictException(blocker);
    });
  }

  /**
   * Why a vendor in review cannot be approved yet, or null when it can. The one check: `approve` refuses with this
   * sentence and the review screen shows it next to the button (T-2507c).
   */
  private async approvalBlocker(
    db: ApprovalDb,
    vendorId: string,
  ): Promise<string | null> {
    const verified = await db.vendorVerificationStep.count({
      where: { vendorId, status: 'VERIFIED' },
    });
    if (verified !== VENDOR_VERIFICATION_STEPS.length) return NOT_ALL_VERIFIED;
    const open = await db.vendorDocumentRequest.count({
      where: {
        vendorId,
        status: { in: [...VENDOR_DOC_REQUEST_OPEN_STATUSES] },
      },
    });
    if (open > 0) return OPEN_REQUESTS;
    // T-1717, D-1710: no approval without the agreement in force accepted.
    const agreement = await vendorAgreementStatus(db, vendorId);
    return agreement.accepted ? null : VENDOR_AGREEMENT_REQUIRED;
  }

  reject(
    caller: Caller,
    vendorId: string,
    dto: VendorVerificationReasonDto,
  ): Promise<VendorVerificationResponse> {
    return this.move(
      caller,
      vendorId,
      'REJECTED',
      dto.reason,
      (_tx, vendor) => {
        if (!IN_REVIEW.includes(vendor.verificationStatus)) {
          throw new ConflictException(DECIDED);
        }
      },
    );
  }

  /** Puts an approved or rejected vendor back to Pending review; the steps keep their results. */
  reopen(
    caller: Caller,
    vendorId: string,
    dto: VendorVerificationReasonDto,
  ): Promise<VendorVerificationResponse> {
    return this.move(
      caller,
      vendorId,
      'PENDING_REVIEW',
      dto.reason,
      (_tx, vendor) => {
        if (IN_REVIEW.includes(vendor.verificationStatus)) {
          throw new ConflictException(NOT_DECIDED);
        }
      },
    );
  }

  private async move(
    caller: Caller,
    vendorId: string,
    to: VendorVerificationStatus,
    reason: string | null,
    check: (
      tx: Tx,
      vendor: { verificationStatus: VendorVerificationStatus },
    ) => void | Promise<void>,
  ): Promise<VendorVerificationResponse> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, true);
    return this.prisma.$transaction(async (tx) => {
      const vendor = await lockVendor(tx, vendorId);
      await check(tx, vendor);
      const { count } = await tx.vendor.updateMany({
        where: { id: vendorId, verificationStatus: vendor.verificationStatus },
        data: { verificationStatus: to },
      });
      if (count !== 1) throw new ConflictException(MOVED);
      const event = await tx.vendorVerificationEvent.create({
        data: {
          vendorId,
          kind:
            to === 'APPROVED'
              ? 'APPROVED'
              : to === 'REJECTED'
                ? 'REJECTED'
                : 'REOPENED',
          fromStatus: vendor.verificationStatus,
          toStatus: to,
          reason,
          actorId: caller.id,
        },
        select: { id: true },
      });
      // T-2153, D-22153: the vendor and its staff are told of the decision, once per review event.
      if (to === 'APPROVED') {
        await notifyVendorReview(tx, vendorId, {
          step: 'APPROVED',
          key: event.id,
        });
      } else if (to === 'REJECTED') {
        await notifyVendorReview(tx, vendorId, {
          step: 'REJECTED',
          key: event.id,
          reason: reason ?? '',
        });
      }
      return this.view(tx, vendorId);
    });
  }

  private async view(
    db: ApprovalDb & Pick<Tx, 'vendor' | 'vendorIdentity'>,
    vendorId: string,
  ): Promise<VendorVerificationResponse> {
    const [vendor, rows, filled] = await Promise.all([
      db.vendor.findUniqueOrThrow({
        where: { id: vendorId },
        select: {
          vendorType: true,
          registrationSource: true,
          verificationStatus: true,
        },
      }),
      db.vendorVerificationStep.findMany({
        where: { vendorId },
        select: {
          step: true,
          status: true,
          note: true,
          decidedAt: true,
          decidedBy: { select: PERSON_SELECT },
        },
      }),
      this.identity.filled(db, vendorId),
    ]);
    const steps = VENDOR_VERIFICATION_STEPS.map((step) => {
      const row = rows.find((r) => r.step === step);
      const status: VendorStepStatus = row?.status ?? 'PENDING';
      return {
        step,
        status,
        note: row?.note ?? null,
        decidedBy: row?.decidedBy ?? null,
        decidedAt: row?.decidedAt?.toISOString() ?? null,
        missing: missingStepFields(vendor.vendorType, step, filled),
      };
    });
    const inReview = IN_REVIEW.includes(vendor.verificationStatus);
    const approvalBlocker = inReview
      ? await this.approvalBlocker(db, vendorId)
      : null;
    return {
      vendorType: vendor.vendorType,
      registrationSource: vendor.registrationSource,
      status: vendor.verificationStatus,
      steps,
      canApprove: inReview && approvalBlocker === null,
      approvalBlocker,
    };
  }
}
