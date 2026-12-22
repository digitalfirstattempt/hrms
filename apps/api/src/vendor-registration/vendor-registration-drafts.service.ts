import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK } from '@fa/shared';
import { isEmail } from 'class-validator';
import { normalizeEmail } from '../auth/email.js';
import { isStaffEmail } from '../auth/login-identity.js';
import {
  hashOnboardingToken,
  LINK_NOT_AVAILABLE,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import { MailService } from '../mail/mail.service.js';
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
  CreatedVendorPublicPageDraftResponse,
  CreatedVendorRegistrationDraftResponse,
  PublicVendorRegistrationDraftResponse,
} from './dto/vendor-registration.response.js';
import {
  publicPageResumeLink,
  resumeLinkMail,
} from './registration-draft-mail.js';
import {
  openRegistrationDraftWhere,
  withoutIdentityNumbers,
  resumeLinkExpiry,
  type RegistrationDraftHome,
} from './registration-drafts.js';
import { VendorRegistrationPublicService } from './vendor-registration-public.service.js';

const FULL =
  'Too many forms are saved on this link. Send your registration, or ask the person who sent the link for a new one.';
const PAGE_FULL =
  'Too many forms are saved on this page. Send your registration, or try again later.';
/** The page mails the link to finish (T-2150a, D-22150a), so it needs an address to send it to. */
const EMAIL_NEEDED =
  'Type your email address, so we can send you the link to finish later.';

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

/** Where a draft is saved, who owns it and what bounds it: a shared link, or the agency's public page. */
type Place = {
  home: RegistrationDraftHome;
  ownerId: string;
  /** When the shared link closes; the public page never does. */
  closesAt: Date | null;
  /** Serialises one place's creates so a burst cannot pass the cap together. */
  lockKey: string;
  full: string;
};

/**
 * Save and resume of the public vendor registration form (T-2150, NEW-062, D-2430). The staff draft row and its
 * resume-link rules (D-384, D-385) carry it: the draft is a `vendor_onboarding_drafts` row with `registrationLinkId`,
 * owned by the link's managing staff member, holding raw text and no vendor. There is no session: the shared link
 * proves which agency, and the resume token (256-bit random, SHA-256 stored, shown once) names the draft. Every refusal
 * is the one 404 of a bad link.
 *
 * The agency's public page (T-2150a, D-22150a) works the same way, with `publicPageAgencyId` as the home: the draft is
 * the agency's, owned by its oldest active Owner, capped per agency, and the first save mails the resume link to the
 * address typed on the form.
 */
@Injectable()
export class VendorRegistrationDraftsService {
  private readonly logger = new Logger(VendorRegistrationDraftsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registration: VendorRegistrationPublicService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  private async linkPlace(linkToken: string, now: Date): Promise<Place> {
    const link = await this.registration.open(linkToken, now);
    return {
      home: { registrationLinkId: link.id },
      ownerId: link.ownerId,
      closesAt: link.expiresAt,
      lockKey: 'vendor-registration-draft:' + link.id,
      full: FULL,
    };
  }

  private async pagePlace(
    pageToken: string,
  ): Promise<Place & { agencyName: string }> {
    const agency = await this.registration.openAgency(pageToken);
    return {
      home: { publicPageAgencyId: agency.agencyId },
      ownerId: agency.ownerId,
      closesAt: null,
      lockKey: 'vendor-page-draft:' + agency.agencyId,
      full: PAGE_FULL,
      agencyName: agency.agencyName,
    };
  }

  /** The first save: a new draft and its resume token. */
  async create(
    linkToken: string,
    dto: SaveVendorRegistrationDraftDto,
    now = new Date(),
  ): Promise<CreatedVendorRegistrationDraftResponse> {
    return this.createIn(await this.linkPlace(linkToken, now), dto, now);
  }

  /**
   * The first save on the agency's public page (T-2150a, D-22150a): the draft, then the mail with the link to finish,
   * sent after the write to the address typed on the form. A mail that cannot go out (mail off, relay failure) never
   * changes the save; `emailed: false` says so, and the page then shows the link. An address that belongs to staff is
   * not mailed either, but answers `emailed: true` like a sent mail, so the public page cannot test which addresses are
   * staff.
   */
  async createOnPage(
    pageToken: string,
    dto: SaveVendorRegistrationDraftDto,
    now = new Date(),
  ): Promise<CreatedVendorPublicPageDraftResponse> {
    const typed = dto.data.contactEmail?.trim() ?? '';
    if (!isEmail(typed)) throw new BadRequestException(EMAIL_NEEDED);
    const place = await this.pagePlace(pageToken);
    const created = await this.createIn(place, dto, now);
    const emailed = await this.deliver(
      normalizeEmail(typed),
      place.agencyName,
      pageToken,
      created.token,
      new Date(created.expiresAt),
    );
    return { ...created, emailed };
  }

  /** Opens a saved form. Opening does not use the link up. */
  async resume(
    linkToken: string,
    token: string,
    now = new Date(),
  ): Promise<PublicVendorRegistrationDraftResponse> {
    return this.resumeIn(await this.linkPlace(linkToken, now), token, now);
  }

  /** Opens a form saved on the agency's public page (T-2150a); a token of another agency or a shared link is the 404. */
  async resumeOnPage(
    pageToken: string,
    token: string,
    now = new Date(),
  ): Promise<PublicVendorRegistrationDraftResponse> {
    return this.resumeIn(await this.pagePlace(pageToken), token, now);
  }

  /** A later save: replaces the text and starts the idle expiry and the resume link's 7 days again. */
  async save(
    linkToken: string,
    dto: UpdateVendorRegistrationDraftDto,
    now = new Date(),
  ): Promise<PublicVendorRegistrationDraftResponse> {
    return this.saveIn(await this.linkPlace(linkToken, now), dto, now);
  }

  /** A later save on the agency's public page (T-2150a). It sends no mail: the link has not changed. */
  async saveOnPage(
    pageToken: string,
    dto: UpdateVendorRegistrationDraftDto,
    now = new Date(),
  ): Promise<PublicVendorRegistrationDraftResponse> {
    return this.saveIn(await this.pagePlace(pageToken), dto, now);
  }

  private async createIn(
    place: Place,
    dto: SaveVendorRegistrationDraftDto,
    now: Date,
  ): Promise<CreatedVendorRegistrationDraftResponse> {
    await clearExpiredDrafts(this.prisma, now);
    const token = newOnboardingToken();
    const expiresAt = idleExpiry(now);
    const linkExpiresAt = resumeLinkExpiry(now, expiresAt, place.closesAt);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${place.lockKey}))`;
      const open = await tx.vendorOnboardingDraft.count({
        where: { ...place.home, ...openWhere(now) },
      });
      if (open >= MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK) {
        throw new ConflictException(place.full);
      }
      return tx.vendorOnboardingDraft.create({
        data: {
          ownerId: place.ownerId,
          ...place.home,
          data: toJson(withoutIdentityNumbers(dto.data)),
          expiresAt,
          linkTokenHash: hashOnboardingToken(token),
          linkExpiresAt,
        },
        select: DRAFT_SELECT,
      });
    });
    return { ...toResponse(row, linkExpiresAt), token };
  }

  private async resumeIn(
    place: Place,
    token: string,
    now: Date,
  ): Promise<PublicVendorRegistrationDraftResponse> {
    const where = openRegistrationDraftWhere(place.home, token, now);
    const row = where
      ? await this.prisma.vendorOnboardingDraft.findFirst({
          where,
          select: DRAFT_SELECT,
        })
      : null;
    if (!row) throw new NotFoundException(LINK_NOT_AVAILABLE);
    return toResponse(row, now);
  }

  private async saveIn(
    place: Place,
    dto: UpdateVendorRegistrationDraftDto,
    now: Date,
  ): Promise<PublicVendorRegistrationDraftResponse> {
    const where = openRegistrationDraftWhere(place.home, dto.token, now);
    if (!where) throw new NotFoundException(LINK_NOT_AVAILABLE);
    const expiresAt = idleExpiry(now);
    const linkExpiresAt = resumeLinkExpiry(now, expiresAt, place.closesAt);
    // The answer is the text as stored, so a save and a later resume show the same thing.
    const stored = withoutIdentityNumbers(dto.data);
    const written = await this.prisma.vendorOnboardingDraft.updateMany({
      where,
      data: { data: toJson(stored), expiresAt, linkExpiresAt },
    });
    if (written.count !== 1) throw new NotFoundException(LINK_NOT_AVAILABLE);
    return { data: stored, expiresAt: linkExpiresAt.toISOString() };
  }

  /**
   * Best effort, like the agency sign-up's mail (D-670): `false` when the mail could not go out. A staff address of any
   * agency is never mailed, so the page cannot be used to send staff mail, yet it answers `true` as a sent mail would:
   * the reply must not tell an anonymous visitor whether an address is staff. The log never holds the link or the
   * address.
   */
  private async deliver(
    to: string,
    agencyName: string,
    pageToken: string,
    resumeToken: string,
    expiresAt: Date,
  ): Promise<boolean> {
    if (!this.mail.isSetUp()) return false;
    try {
      if (await isStaffEmail(this.prisma, to)) return true;
      const link = publicPageResumeLink(
        this.config.getOrThrow<string>('WEB_ORIGIN'),
        pageToken,
        resumeToken,
      );
      await this.mail.send(resumeLinkMail(to, agencyName, link, expiresAt));
      return true;
    } catch (error) {
      this.logger.warn(
        `Resume link mail for a public page draft was not sent: ${error instanceof Error ? error.constructor.name : 'unknown error'}.`,
      );
      return false;
    }
  }
}
