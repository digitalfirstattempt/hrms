import { Injectable, NotFoundException } from '@nestjs/common';
import {
  LINK_NOT_AVAILABLE,
  hashOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorsService } from '../vendors/vendors.service.js';
import type { RegisterVendorDto } from './dto/vendor-registration.dto.js';
import type {
  PublicVendorRegistrationLinkResponse,
  PublicVendorRegistrationReceiptResponse,
} from './dto/vendor-registration.response.js';

/**
 * The public side of vendor self-registration (T-1905, D-1735). The secret token is the credential; an unknown,
 * expired or revoked link is one and the same 404, so nothing tells them apart. Nothing of a vendor, staff
 * member or other agency is returned, only the agency's name and the new vendor's code.
 */
@Injectable()
export class VendorRegistrationPublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vendors: VendorsService,
  ) {}

  private async open(token: string, now: Date) {
    const link = await this.prisma.vendorRegistrationLink.findFirst({
      where: {
        tokenHash: hashOnboardingToken(token),
        revokedAt: null,
        expiresAt: { gt: now },
        agency: { archivedAt: null },
      },
      select: {
        id: true,
        agencyId: true,
        ownerId: true,
        createdById: true,
        expiresAt: true,
        agency: { select: { name: true } },
      },
    });
    if (!link) throw new NotFoundException(LINK_NOT_AVAILABLE);
    return link;
  }

  async link(
    token: string,
    now = new Date(),
  ): Promise<PublicVendorRegistrationLinkResponse> {
    const link = await this.open(token, now);
    return {
      agencyName: link.agency.name,
      expiresAt: link.expiresAt.toISOString(),
    };
  }

  async register(
    token: string,
    dto: RegisterVendorDto,
    now = new Date(),
  ): Promise<PublicVendorRegistrationReceiptResponse> {
    const link = await this.open(token, now);
    const { code } = await this.vendors.registerThroughLink(link, dto);
    return { reference: `VEN-${String(code).padStart(4, '0')}` };
  }
}
