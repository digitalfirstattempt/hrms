import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK } from '@fa/shared';
import {
  hashOnboardingToken,
  LINK_NOT_AVAILABLE,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  clearExpiredDrafts,
  idleExpiry,
  openWhere,
  toJson,
} from '../vendors/vendor-drafts.service.js';
import type {
  SaveVendorRegistrationDraftDto,
  UpdateVendorRegistrationDraftDto,
  VendorRegistrationDraftData,
} from './dto/vendor-registration.dto.js';
import type {
  CreatedVendorRegistrationDraftResponse,
  PublicVendorRegistrationDraftResponse,
} from './dto/vendor-registration.response.js';
import {
  openRegistrationDraftWhere,
  resumeLinkExpiry,
} from './registration-drafts.js';
import { VendorRegistrationPublicService } from './vendor-registration-public.service.js';

const FULL =
  'Too many forms are saved on this link. Send your registration, or ask your First Attempt contact for a new link.';

const DRAFT_SELECT = { data: true, linkExpiresAt: true } as const;

function toResponse(
  row: { data: unknown; linkExpiresAt: Date | null },
  fallback: Date,
): PublicVendorRegistrationDraftResponse {
  return {
    data: row.data as VendorRegistrationDraftData,
    expiresAt: (row.linkExpiresAt ?? fallback).toISOString(),
  };
}

/**
 * Save and resume of the public vendor registration form (T-2150, NEW-062, D-2430). The staff draft row and its
 * resume-link rules (D-384, D-385) carry it: the draft is a `vendor_onboarding_drafts` row with `registrationLinkId`,
 * owned by the link's managing staff member, holding raw text and no vendor. There is no session: the shared link
 * proves which agency, and the resume token (256-bit random, SHA-256 stored, shown once) names the draft. Every refusal
 * is the one 404 of a bad link.
 */
@Injectable()
export class VendorRegistrationDraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registration: VendorRegistrationPublicService,
  ) {}

  /** The first save: a new draft and its resume token. */
  async create(
    linkToken: string,
    dto: SaveVendorRegistrationDraftDto,
    now = new Date(),
  ): Promise<CreatedVendorRegistrationDraftResponse> {
    const link = await this.registration.open(linkToken, now);
    await clearExpiredDrafts(this.prisma, now);
    const token = newOnboardingToken();
    const expiresAt = idleExpiry(now);
    const linkExpiresAt = resumeLinkExpiry(now, expiresAt, link.expiresAt);
    const row = await this.prisma.$transaction(async (tx) => {
      // Serialise one link's creates so a burst cannot pass the cap together.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'vendor-registration-draft:' + link.id}))`;
      const open = await tx.vendorOnboardingDraft.count({
        where: { registrationLinkId: link.id, ...openWhere(now) },
      });
      if (open >= MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK) {
        throw new ConflictException(FULL);
      }
      return tx.vendorOnboardingDraft.create({
        data: {
          ownerId: link.ownerId,
          registrationLinkId: link.id,
          data: toJson(dto.data),
          expiresAt,
          linkTokenHash: hashOnboardingToken(token),
          linkExpiresAt,
        },
        select: DRAFT_SELECT,
      });
    });
    return { ...toResponse(row, linkExpiresAt), token };
  }

  /** Opens a saved form. Opening does not use the link up. */
  async resume(
    linkToken: string,
    token: string,
    now = new Date(),
  ): Promise<PublicVendorRegistrationDraftResponse> {
    const link = await this.registration.open(linkToken, now);
    const where = openRegistrationDraftWhere(link.id, token, now);
    const row = where
      ? await this.prisma.vendorOnboardingDraft.findFirst({
          where,
          select: DRAFT_SELECT,
        })
      : null;
    if (!row) throw new NotFoundException(LINK_NOT_AVAILABLE);
    return toResponse(row, now);
  }

  /** A later save: replaces the text and starts the idle expiry and the resume link's 7 days again. */
  async save(
    linkToken: string,
    dto: UpdateVendorRegistrationDraftDto,
    now = new Date(),
  ): Promise<PublicVendorRegistrationDraftResponse> {
    const link = await this.registration.open(linkToken, now);
    const where = openRegistrationDraftWhere(link.id, dto.token, now);
    if (!where) throw new NotFoundException(LINK_NOT_AVAILABLE);
    const expiresAt = idleExpiry(now);
    const linkExpiresAt = resumeLinkExpiry(now, expiresAt, link.expiresAt);
    const written = await this.prisma.vendorOnboardingDraft.updateMany({
      where,
      data: { data: toJson(dto.data), expiresAt, linkExpiresAt },
    });
    if (written.count !== 1) throw new NotFoundException(LINK_NOT_AVAILABLE);
    return { data: dto.data, expiresAt: linkExpiresAt.toISOString() };
  }
}
