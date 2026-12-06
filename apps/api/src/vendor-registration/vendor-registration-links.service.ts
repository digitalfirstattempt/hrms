import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  isOwner,
  MANAGEMENT_ROLES,
  VENDOR_PUBLIC_REGISTRATION_PATH,
  VENDOR_REGISTRATION_LINK_DAYS,
  type VendorRegistrationLinkState,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { vendorRegistrationLinkScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  hashOnboardingToken,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import type {
  CreateVendorRegistrationLinkDto,
  ListVendorRegistrationLinksQuery,
} from './dto/vendor-registration.dto.js';
import type {
  CreatedVendorPublicRegistrationPageResponse,
  CreatedVendorRegistrationLinkResponse,
  VendorPublicRegistrationPageResponse,
  VendorRegistrationLinkPage,
  VendorRegistrationLinkResponse,
} from './dto/vendor-registration.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This link was not found.';
const NOT_REVOCABLE = 'Only a link that is still open can be revoked.';
const DAY_MS = 24 * 60 * 60 * 1000;

const LINK_SELECT = {
  id: true,
  label: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
  createdBy: { select: PERSON_SELECT },
  owner: { select: PERSON_SELECT },
  _count: { select: { vendors: true } },
} satisfies Prisma.VendorRegistrationLinkSelect;

type LinkRow = Prisma.VendorRegistrationLinkGetPayload<{
  select: typeof LINK_SELECT;
}>;

/** The state of a link, worked out on read and never stored (the twin of `stateWhere`). */
export function linkState(
  row: Pick<LinkRow, 'revokedAt' | 'expiresAt'>,
  now: Date,
): VendorRegistrationLinkState {
  if (row.revokedAt) return 'REVOKED';
  return row.expiresAt <= now ? 'EXPIRED' : 'OPEN';
}

function stateWhere(
  state: VendorRegistrationLinkState,
  now: Date,
): Prisma.VendorRegistrationLinkWhereInput {
  switch (state) {
    case 'REVOKED':
      return { revokedAt: { not: null } };
    case 'EXPIRED':
      return { revokedAt: null, expiresAt: { lte: now } };
    case 'OPEN':
      return { revokedAt: null, expiresAt: { gt: now } };
  }
}

function toResponse(row: LinkRow, now: Date): VendorRegistrationLinkResponse {
  return {
    id: row.id,
    label: row.label,
    state: linkState(row, now),
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    owner: row.owner,
    vendorsCount: row._count.vendors,
  };
}

/**
 * Vendor registration links (T-1905, D-1930): issued and revoked by the Owner and Managers, read through
 * `vendorRegistrationLinkScope`. The token is made here, shown once and stored only as its SHA-256.
 */
@Injectable()
export class VendorRegistrationLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  /**
   * The agency's always-on public registration page (T-2049, D-2141): whether it is on and whether its link was made.
   * The token is never read back: only its hash is stored (T-2090, D-2200).
   */
  async publicPage(
    caller: Caller,
  ): Promise<VendorPublicRegistrationPageResponse> {
    const agency = await this.prisma.agency.findUniqueOrThrow({
      where: { id: caller.agencyId },
      select: { vendorRegistrationTokenHash: true },
    });
    return {
      enabled: await this.settings.get(
        'vendors.publicRegistration',
        caller.agencyId,
      ),
      hasLink: agency.vendorRegistrationTokenHash !== null,
    };
  }

  /**
   * Makes the public page's link (T-2090, D-2200): a fresh token, stored as its SHA-256 and shown only in this answer.
   * A link made before stops working. The Owner only, as the link lives on the agency's website.
   */
  async makePublicPageLink(
    caller: Caller,
  ): Promise<CreatedVendorPublicRegistrationPageResponse> {
    if (!isOwner(caller.role)) {
      throw new ForbiddenException(
        'Only the Owner can make the public page link.',
      );
    }
    const token = newOnboardingToken();
    await this.prisma.agency.update({
      where: { id: caller.agencyId },
      data: { vendorRegistrationTokenHash: hashOnboardingToken(token) },
    });
    return {
      enabled: await this.settings.get(
        'vendors.publicRegistration',
        caller.agencyId,
      ),
      hasLink: true,
      token,
      path: `${VENDOR_PUBLIC_REGISTRATION_PATH}/${token}`,
    };
  }

  async create(
    caller: Caller,
    dto: CreateVendorRegistrationLinkDto,
    now = new Date(),
  ): Promise<CreatedVendorRegistrationLinkResponse> {
    // The Owner may name a Manager or the Owner; a Manager manages their own vendors only.
    if (!isOwner(caller.role) && dto.ownerId && dto.ownerId !== caller.id) {
      throw new ForbiddenException(
        'Only the Owner can give a link to another manager.',
      );
    }
    const ownerId = isOwner(caller.role)
      ? (dto.ownerId ?? caller.id)
      : caller.id;
    const manager = await this.prisma.user.findFirst({
      where: {
        id: ownerId,
        ...inAgency(caller),
        role: { in: [...MANAGEMENT_ROLES] },
        archivedAt: null,
      },
      select: { id: true },
    });
    if (!manager) {
      throw new BadRequestException(
        'Choose an active manager or the Owner to manage these vendors.',
      );
    }
    const token = newOnboardingToken();
    const days = dto.days ?? VENDOR_REGISTRATION_LINK_DAYS;
    const row = await this.prisma.vendorRegistrationLink.create({
      data: {
        agencyId: caller.agencyId,
        tokenHash: hashOnboardingToken(token),
        label: dto.label ?? null,
        ownerId,
        createdById: caller.id,
        expiresAt: new Date(now.getTime() + days * DAY_MS),
      },
      select: LINK_SELECT,
    });
    return { ...toResponse(row, now), token };
  }

  async list(
    caller: Caller,
    query: ListVendorRegistrationLinksQuery,
    now = new Date(),
  ): Promise<VendorRegistrationLinkPage> {
    const where: Prisma.VendorRegistrationLinkWhereInput = {
      AND: [
        vendorRegistrationLinkScope(caller),
        query.state ? stateWhere(query.state, now) : {},
        query.q ? { label: { contains: query.q, mode: 'insensitive' } } : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorRegistrationLink.findMany({
        where,
        select: LINK_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorRegistrationLink.count({ where }),
    ]);
    return {
      items: rows.map((r) => toResponse(r, now)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Closes a link that is still open; vendors already registered stay. */
  async revoke(
    caller: Caller,
    id: string,
    now = new Date(),
  ): Promise<VendorRegistrationLinkResponse> {
    const found = await this.prisma.vendorRegistrationLink.findFirst({
      where: { AND: [{ id }, vendorRegistrationLinkScope(caller)] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(NOT_FOUND);
    const { count } = await this.prisma.vendorRegistrationLink.updateMany({
      // Open means not revoked and not past its expiry (`linkState`): an expired link is refused, not restamped as revoked.
      where: { id, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now, revokedById: caller.id },
    });
    if (count === 0) throw new ConflictException(NOT_REVOCABLE);
    const row = await this.prisma.vendorRegistrationLink.findUniqueOrThrow({
      where: { id },
      select: LINK_SELECT,
    });
    return toResponse(row, now);
  }
}
