import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  VENDOR_AGREEMENT_CHANGED,
  VENDOR_AGREEMENT_DEFAULT_BODY,
  VENDOR_AGREEMENT_DEFAULT_VERSION,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { isPlatformOperator } from '../common/agency.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findVendorInScope } from './vendor-access.js';
import {
  vendorAgreementStatus,
  type VendorAgreementStatus,
} from './vendor-agreement-gate.js';
import type {
  PublishVendorAgreementTermsDto,
  VendorAgreementTermsResponse,
} from './dto/vendor-agreement-terms.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

/**
 * The versioned vendor agreement text (T-1652, D-1701). Anyone who adds vendors reads the version in force; only a
 * platform admin publishes a new one. Rows are never edited, so every version stays readable.
 */
@Injectable()
export class VendorAgreementTermsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The version in force, read through `db` so the wizard's submit can read it inside its transaction. */
  async current(
    db: Pick<Prisma.TransactionClient, 'vendorAgreementTerm'> = this.prisma,
  ): Promise<VendorAgreementTermsResponse> {
    const row = await db.vendorAgreementTerm.findFirst({
      orderBy: { version: 'desc' },
      select: { version: true, body: true, createdAt: true },
    });
    if (!row) {
      return {
        version: VENDOR_AGREEMENT_DEFAULT_VERSION,
        body: VENDOR_AGREEMENT_DEFAULT_BODY,
        publishedAt: null,
      };
    }
    return {
      version: row.version,
      body: row.body,
      publishedAt: row.createdAt.toISOString(),
    };
  }

  async publish(
    caller: Caller,
    dto: PublishVendorAgreementTermsDto,
  ): Promise<VendorAgreementTermsResponse> {
    if (!isPlatformOperator(caller)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const created = await this.prisma.$transaction(async (tx) => {
      // One publisher at a time, so two requests never take the same version.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('vendor-agreement-terms'))`;
      const { version } = await this.current(tx);
      return tx.vendorAgreementTerm.create({
        data: { version: version + 1, body: dto.body, createdById: caller.id },
        select: { version: true, body: true, createdAt: true },
      });
    });
    return {
      version: created.version,
      body: created.body,
      publishedAt: created.createdAt.toISOString(),
    };
  }

  /** Where one vendor stands on the version in force (T-1717, D-1710). */
  async status(
    caller: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
    vendorId: string,
  ): Promise<VendorAgreementStatus> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    return vendorAgreementStatus(this.prisma, vendorId);
  }

  /**
   * The vendor accepts the version in force on its own registration form (T-1702, D-2201, Excel Vendor Agreement step 5),
   * inside the transaction that writes the vendor. It has no login yet, so the row keeps the contact's name and email
   * as they were sent. 409 when the version is not the one in force.
   */
  async acceptAtRegistration(
    tx: Prisma.TransactionClient,
    vendorId: string,
    version: number,
    acceptedByName: string,
    now = new Date(),
  ): Promise<void> {
    const agreement = await this.current(tx);
    if (agreement.version !== version) {
      throw new ConflictException(VENDOR_AGREEMENT_CHANGED);
    }
    await tx.vendorAgreementAcceptance.create({
      data: {
        vendorId,
        version,
        bodySnapshot: agreement.body,
        acceptanceMethod: 'SELF_REGISTRATION',
        acceptedByName,
        acceptedAt: now,
      },
    });
  }

  /**
   * The vendor accepts the version in force itself (T-1718, D-1718). `vendor` is the signed-in portal login; only a
   * main login may accept, and the row keeps who (the login's id, name and email) and when. The version must be the
   * one in force when the row is written (409 otherwise); a vendor that already accepted it is a no-op. No staff
   * route writes this row.
   */
  async acceptAsVendor(
    vendor: Pick<
      VendorSession,
      'id' | 'userId' | 'isMain' | 'contactName' | 'email'
    >,
    version: number,
    now = new Date(),
  ): Promise<VendorAgreementStatus> {
    if (!vendor.isMain) {
      throw new ForbiddenException(
        'Only the main vendor login can accept the agreement.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const agreement = await this.current(tx);
      if (agreement.version !== version) {
        throw new ConflictException(VENDOR_AGREEMENT_CHANGED);
      }
      const existing = await tx.vendorAgreementAcceptance.findUnique({
        where: { vendorId_version: { vendorId: vendor.id, version } },
        select: { id: true },
      });
      if (!existing) {
        await tx.vendorAgreementAcceptance.create({
          data: {
            vendorId: vendor.id,
            version,
            bodySnapshot: agreement.body,
            acceptanceMethod: 'VENDOR_PORTAL',
            acceptedByVendorUserId: vendor.userId,
            acceptedByName: `${vendor.contactName} <${vendor.email}>`,
            acceptedAt: now,
          },
        });
      }
      return vendorAgreementStatus(tx, vendor.id);
    });
  }
}
