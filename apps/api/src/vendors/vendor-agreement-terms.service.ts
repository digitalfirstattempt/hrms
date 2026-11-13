import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  VENDOR_AGREEMENT_DEFAULT_BODY,
  VENDOR_AGREEMENT_DEFAULT_VERSION,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { isPlatformOperator } from '../common/agency.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PublishVendorAgreementTermsDto,
  VendorAgreementTermsResponse,
} from './dto/vendor-agreement-terms.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

/**
 * The versioned vendor agreement text (T-1652, D-1181). Anyone who adds vendors reads the version in force; only a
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
}
