import { Injectable, NotFoundException } from '@nestjs/common';
import {
  VENDOR_REGISTRATION_IDENTITY_KEYS,
  type VendorRegistrationIdentityKey,
} from '@fa/shared';
import {
  LINK_NOT_AVAILABLE,
  hashOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { FileStorageService } from '../common/file-storage.service.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorAgreementTermsService } from '../vendors/vendor-agreement-terms.service.js';
import { notifyVendorOnboarding } from '../vendors/vendor-onboarding-notices.js';
import {
  assertIdentityFitsType,
  vendorEnteredIdentity,
  VendorIdentityService,
} from '../vendors/vendor-identity.service.js';
import { VendorsService } from '../vendors/vendors.service.js';
import type { RegisterVendorDto } from './dto/vendor-registration.dto.js';
import { endRegistrationDraft } from './registration-drafts.js';
import {
  createRegistrationRequests,
  removeStored,
  storeRegistrationDocuments,
  type RegistrationFiles,
} from './registration-documents.js';
import type {
  PublicVendorRegistrationAgencyResponse,
  PublicVendorRegistrationLinkResponse,
  PublicVendorRegistrationReceiptResponse,
} from './dto/vendor-registration.response.js';

/** The vendor columns of a registration: the identity numbers taken out (they go to `vendor_identities`). */
function withoutIdentity<T extends object>(
  fields: T,
): Omit<T, VendorRegistrationIdentityKey> {
  const identityKeys = new Set<string>(VENDOR_REGISTRATION_IDENTITY_KEYS);
  return Object.fromEntries(
    Object.entries(fields).filter(([key]) => !identityKeys.has(key)),
  ) as Omit<T, VendorRegistrationIdentityKey>;
}

/**
 * The public side of vendor self-registration (T-1905, D-1930). The secret token is the credential; an unknown,
 * expired or revoked link is one and the same 404, so nothing tells them apart. Nothing of a vendor, staff
 * member or other agency is returned, only the agency's name and the new vendor's code.
 */
@Injectable()
export class VendorRegistrationPublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vendors: VendorsService,
    private readonly settings: AppSettingsService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
    private readonly terms: VendorAgreementTermsService,
    private readonly identity: VendorIdentityService,
  ) {}

  /**
   * Writes the vendor with its KYC files (T-2065, D-2142): the files are checked and stored first, then the vendor row
   * and one submitted document request per file go in one transaction; the files are removed if that fails. The
   * identity numbers the vendor typed (T-2340, D-22340) are written in the same transaction, encrypted, logged as
   * `REGISTERED` with the registration's staff actor; never as vendor columns.
   */
  private async withDocuments(
    agencyId: string,
    actorId: string,
    dto: Omit<RegisterVendorDto, 'resumeToken'>,
    files: RegistrationFiles | undefined,
    write: (
      vendor: Omit<
        RegisterVendorDto,
        | 'acceptedAgreementVersion'
        | 'resumeToken'
        | VendorRegistrationIdentityKey
      >,
      inTransaction: Parameters<VendorsService['registerPublicly']>[2],
    ) => Promise<{ code: number }>,
    alsoInTransaction?: Parameters<VendorsService['registerPublicly']>[2],
  ): Promise<PublicVendorRegistrationReceiptResponse> {
    const { acceptedAgreementVersion, ...fields } = dto;
    // The column's default when the form names none.
    const vendorType = dto.vendorType ?? 'AGENCY';
    const identity = vendorEnteredIdentity(fields);
    assertIdentityFitsType(vendorType, identity);
    const vendor = withoutIdentity(fields);
    const stored = await storeRegistrationDocuments(
      this.storage,
      vendorType,
      files,
    );
    try {
      const { code } = await write(vendor, async (tx, vendorId) => {
        // The agreement the vendor ticked is locked with the vendor (T-1702, D-2201).
        await this.terms.acceptAtRegistration(
          tx,
          vendorId,
          acceptedAgreementVersion,
          `${vendor.contactName} <${vendor.contactEmail}>`,
        );
        await createRegistrationRequests(
          tx,
          this.limits,
          { vendorId, agencyId, actorId },
          stored,
        );
        await this.identity.registerInTransaction(
          tx,
          { id: vendorId, agencyId, vendorType },
          identity,
          actorId,
        );
        // T-2089, D-2291: staff hear of a registration that came with its KYC files.
        if (stored.length > 0) {
          await notifyVendorOnboarding(tx, vendorId, 'REGISTERED');
        }
        await alsoInTransaction?.(tx, vendorId);
      });
      return { reference: `VEN-${String(code).padStart(4, '0')}` };
    } catch (error) {
      await removeStored(this.storage, stored);
      throw error;
    }
  }

  /** The open link behind a token, or the one 404 (also the guard's check before the upload is read, T-2090). */
  async open(token: string, now = new Date()) {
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
      agreement: await this.terms.current(),
    };
  }

  async register(
    token: string,
    dto: RegisterVendorDto,
    files: RegistrationFiles | undefined,
    now = new Date(),
  ): Promise<PublicVendorRegistrationReceiptResponse> {
    const link = await this.open(token, now);
    // The resume token names the vendor's saved form (T-2150, D-2430); it is never a vendor field.
    const { resumeToken, ...registration } = dto;
    return this.withDocuments(
      link.agencyId,
      link.createdById,
      registration,
      files,
      (vendor, inTransaction) =>
        this.vendors.registerThroughLink(link, vendor, inTransaction),
      // A registration sent from a saved form ends that draft with it (T-2150, D-2430).
      (tx, vendorId) =>
        endRegistrationDraft(
          tx,
          { registrationLinkId: link.id },
          resumeToken,
          vendorId,
          now,
        ),
    );
  }

  /**
   * The agency behind a public page token (T-2049, D-2141), with the Owner who manages its vendors. An unknown token, an
   * archived agency, a page the Owner turned off or an agency with no active Owner are one and the same 404.
   */
  async openAgency(token: string) {
    const agency = await this.prisma.agency.findFirst({
      where: {
        vendorRegistrationTokenHash: hashOnboardingToken(token),
        archivedAt: null,
      },
      select: {
        id: true,
        name: true,
        users: {
          where: { role: 'BOSS', archivedAt: null },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true },
        },
      },
    });
    const owner = agency?.users[0];
    if (
      !agency ||
      !owner ||
      !(await this.settings.get('vendors.publicRegistration', agency.id))
    ) {
      throw new NotFoundException(LINK_NOT_AVAILABLE);
    }
    return { agencyId: agency.id, agencyName: agency.name, ownerId: owner.id };
  }

  /** The agreement PDF for a vendor on an open link or page (T-2066, D-2202); anything else is the one 404. */
  async agreementPdf(
    kind: 'link' | 'agency',
    token: string,
  ): Promise<StoredFile> {
    if (kind === 'link') await this.open(token);
    else await this.openAgency(token);
    return this.terms.currentPdf();
  }

  async agency(token: string): Promise<PublicVendorRegistrationAgencyResponse> {
    const { agencyName } = await this.openAgency(token);
    return { agencyName, agreement: await this.terms.current() };
  }

  async registerPublicly(
    token: string,
    dto: RegisterVendorDto,
    files: RegistrationFiles | undefined,
    now = new Date(),
  ): Promise<PublicVendorRegistrationReceiptResponse> {
    const agency = await this.openAgency(token);
    const { resumeToken, ...registration } = dto;
    return this.withDocuments(
      agency.agencyId,
      agency.ownerId,
      registration,
      files,
      (vendor, inTransaction) =>
        this.vendors.registerPublicly(agency, vendor, inTransaction),
      // A registration sent from a form saved on this page ends that draft with it (T-2150a, D-22150a).
      (tx, vendorId) =>
        endRegistrationDraft(
          tx,
          { publicPageAgencyId: agency.agencyId },
          resumeToken,
          vendorId,
          now,
        ),
    );
  }
}
