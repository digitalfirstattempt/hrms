import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  isOwner,
  MAX_OPEN_VENDOR_DRAFTS,
  VENDOR_DRAFT_IDLE_DAYS,
  VENDOR_DRAFT_LINK_DAYS,
  type VendorDraftState,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  hashOnboardingToken,
  LINK_NOT_AVAILABLE,
  looksLikeToken,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SubmitVendorDraftDto } from './dto/vendor-agreement-terms.dto.js';
import type {
  ListVendorDraftsQuery,
  SaveVendorDraftDto,
  VendorDraftData,
} from './dto/vendor-draft.dto.js';
import type {
  VendorDraftLinkResponse,
  VendorDraftPage,
  VendorDraftResponse,
} from './dto/vendor-draft.response.js';
import type { VendorResponse } from './dto/vendor.response.js';
import { VendorsService } from './vendors.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This draft was not found.';
const NOT_OPEN: Record<Exclude<VendorDraftState, 'OPEN'>, string> = {
  EXPIRED: 'This draft has expired. Start a new one.',
  SUBMITTED: 'This draft was already submitted.',
  DISCARDED: 'This draft was discarded.',
};
const NO_LONGER_OPEN = 'This draft is no longer open.';
const TOO_MANY = `You already have ${MAX_OPEN_VENDOR_DRAFTS} open drafts. Submit or discard one first.`;
export const DAY_MS = 86_400_000;

const DRAFT_SELECT = {
  id: true,
  step: true,
  data: true,
  linkTokenHash: true,
  linkExpiresAt: true,
  expiresAt: true,
  submittedAt: true,
  vendorId: true,
  discardedAt: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: PERSON_SELECT },
} satisfies Prisma.VendorOnboardingDraftSelect;

type DraftRow = Prisma.VendorOnboardingDraftGetPayload<{
  select: typeof DRAFT_SELECT;
}>;

/** A draft a vendor saved itself, on a shared link (T-2150, D-2430) or the agency's public page (T-2150a), is never a staff draft. */
const STAFF_DRAFT = {
  registrationLinkId: null,
  publicPageAgencyId: null,
} as const satisfies Prisma.VendorOnboardingDraftWhereInput;

/**
 * The Owner reaches every staff draft of the agency, a Manager their own; anyone else's is a 404. The agency is the
 * owner's (a draft has no `agencyId` of its own; T-2150a bound the Owner's case to it).
 */
function draftScope(caller: Caller): Prisma.VendorOnboardingDraftWhereInput {
  return isOwner(caller.role)
    ? { ...STAFF_DRAFT, owner: { agencyId: caller.agencyId } }
    : { ownerId: caller.id, ...STAFF_DRAFT };
}

/** Not submitted, not discarded and not idle past its expiry. */
export function openWhere(now: Date): Prisma.VendorOnboardingDraftWhereInput {
  return {
    submittedAt: null,
    discardedAt: null,
    expiresAt: { gt: now },
  };
}

function stateOf(row: DraftRow, now: Date): VendorDraftState {
  if (row.submittedAt) return 'SUBMITTED';
  if (row.discardedAt) return 'DISCARDED';
  return row.expiresAt <= now ? 'EXPIRED' : 'OPEN';
}

function stateWhere(
  state: VendorDraftState,
  now: Date,
): Prisma.VendorOnboardingDraftWhereInput {
  switch (state) {
    case 'OPEN':
      return openWhere(now);
    case 'EXPIRED':
      return {
        submittedAt: null,
        discardedAt: null,
        expiresAt: { lte: now },
      };
    case 'SUBMITTED':
      return { submittedAt: { not: null } };
    case 'DISCARDED':
      return { discardedAt: { not: null } };
  }
}

export const idleExpiry = (now: Date) =>
  new Date(now.getTime() + VENDOR_DRAFT_IDLE_DAYS * DAY_MS);

/** Only the keys that were sent; JSON has no `undefined`. */
export function toJson(data: VendorDraftData): Prisma.InputJsonObject {
  return Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );
}

function toResponse(row: DraftRow, now: Date): VendorDraftResponse {
  const hasLink =
    row.linkTokenHash !== null &&
    row.linkExpiresAt !== null &&
    row.linkExpiresAt > now &&
    stateOf(row, now) === 'OPEN';
  return {
    id: row.id,
    state: stateOf(row, now),
    step: row.step,
    // An expired draft shows no input: it is cleared from the table on the next create or list (D-384).
    data: stateOf(row, now) === 'EXPIRED' ? {} : (row.data as VendorDraftData),
    owner: row.owner,
    hasLink,
    linkExpiresAt: hasLink ? row.linkExpiresAt!.toISOString() : null,
    expiresAt: row.expiresAt.toISOString(),
    vendorId: row.vendorId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Drops the typed text and the link of every draft that idled out, staff and vendor drafts alike (D-384, D-2430).
 * Only rows that still hold something are touched.
 */
export async function clearExpiredDrafts(
  prisma: PrismaService,
  now: Date,
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "vendor_onboarding_drafts"
    SET "data" = '{}'::jsonb, "linkTokenHash" = NULL, "linkExpiresAt" = NULL
    WHERE "submittedAt" IS NULL AND "discardedAt" IS NULL AND "expiresAt" <= ${now}
      AND ("data" <> '{}'::jsonb OR "linkTokenHash" IS NOT NULL)`;
}

/**
 * Save and resume of the add-vendor wizard (T-875, F-142, D-384 to D-386). A draft holds what a staff member
 * typed; no vendor exists until `submit`. The resume link is a random token whose SHA-256 is stored; it opens
 * only for a signed-in person who may reach the draft, and stops when it expires, is revoked, or the draft ends.
 */
@Injectable()
export class VendorDraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vendors: VendorsService,
  ) {}

  async create(
    caller: Caller,
    dto: SaveVendorDraftDto,
    now = new Date(),
  ): Promise<VendorDraftResponse> {
    await this.clearExpired(now);
    const row = await this.prisma.$transaction(async (tx) => {
      // Serialise one person's creates so two tabs cannot pass the cap together.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'vendor-draft:' + caller.id}))`;
      const open = await tx.vendorOnboardingDraft.count({
        where: {
          ownerId: caller.id,
          ...STAFF_DRAFT,
          ...openWhere(now),
        },
      });
      if (open >= MAX_OPEN_VENDOR_DRAFTS) throw new ConflictException(TOO_MANY);
      return tx.vendorOnboardingDraft.create({
        data: {
          ownerId: caller.id,
          step: dto.step,
          data: toJson(dto.data),
          expiresAt: idleExpiry(now),
        },
        select: DRAFT_SELECT,
      });
    });
    return toResponse(row, now);
  }

  async list(
    caller: Caller,
    query: ListVendorDraftsQuery,
    now = new Date(),
  ): Promise<VendorDraftPage> {
    await this.clearExpired(now);
    const where: Prisma.VendorOnboardingDraftWhereInput = {
      AND: [draftScope(caller), stateWhere(query.state ?? 'OPEN', now)],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorOnboardingDraft.findMany({
        where,
        select: DRAFT_SELECT,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorOnboardingDraft.count({ where }),
    ]);
    return {
      items: rows.map((row) => toResponse(row, now)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async findOne(
    caller: Caller,
    id: string,
    now = new Date(),
  ): Promise<VendorDraftResponse> {
    return toResponse(await this.inScope(caller, id), now);
  }

  /** Saves the typed text and the step, and starts the idle expiry again. */
  async save(
    caller: Caller,
    id: string,
    dto: SaveVendorDraftDto,
    now = new Date(),
  ): Promise<VendorDraftResponse> {
    await this.assertOpen(caller, id, now);
    await this.writeOpen(caller, id, now, {
      step: dto.step,
      data: toJson(dto.data),
      expiresAt: idleExpiry(now),
    });
    return this.settled(caller, id, now);
  }

  /** A new resume link; an earlier one stops working. The token is returned once. */
  async issueLink(
    caller: Caller,
    id: string,
    now = new Date(),
  ): Promise<VendorDraftLinkResponse> {
    const draft = await this.assertOpen(caller, id, now);
    const token = newOnboardingToken();
    const linkExpiresAt = new Date(
      Math.min(
        now.getTime() + VENDOR_DRAFT_LINK_DAYS * DAY_MS,
        draft.expiresAt.getTime(),
      ),
    );
    await this.writeOpen(caller, id, now, {
      linkTokenHash: hashOnboardingToken(token),
      linkExpiresAt,
    });
    return { draft: await this.settled(caller, id, now), token };
  }

  async revokeLink(
    caller: Caller,
    id: string,
    now = new Date(),
  ): Promise<VendorDraftResponse> {
    await this.inScope(caller, id);
    await this.prisma.vendorOnboardingDraft.updateMany({
      where: { AND: [{ id }, draftScope(caller)] },
      data: { linkTokenHash: null, linkExpiresAt: null },
    });
    return this.findOne(caller, id, now);
  }

  /** Ends an open draft and drops what it held. */
  async discard(
    caller: Caller,
    id: string,
    now = new Date(),
  ): Promise<VendorDraftResponse> {
    await this.assertOpen(caller, id, now);
    await this.writeOpen(caller, id, now, {
      discardedAt: now,
      data: {},
      linkTokenHash: null,
      linkExpiresAt: null,
    });
    return this.settled(caller, id, now);
  }

  /**
   * Opens the draft a link names. Every refusal (malformed, unknown, expired, revoked, ended, someone
   * else's draft) is the same 404, so a guess learns nothing.
   */
  async resume(
    caller: Caller,
    token: string,
    now = new Date(),
  ): Promise<VendorDraftResponse> {
    if (!looksLikeToken(token)) throw new NotFoundException(LINK_NOT_AVAILABLE);
    const row = await this.prisma.vendorOnboardingDraft.findFirst({
      where: {
        AND: [
          { linkTokenHash: hashOnboardingToken(token) },
          { linkExpiresAt: { gt: now } },
          draftScope(caller),
          openWhere(now),
        ],
      },
      select: DRAFT_SELECT,
    });
    if (!row) throw new NotFoundException(LINK_NOT_AVAILABLE);
    return toResponse(row, now);
  }

  /** Creates the vendor from the final form and ends the draft in one transaction. */
  async submit(
    caller: Caller,
    id: string,
    body: SubmitVendorDraftDto,
    now = new Date(),
  ): Promise<VendorResponse> {
    await this.assertOpen(caller, id, now);
    return this.vendors.create(caller, body, async (tx, vendorId) => {
      // No acceptance is written here: the vendor accepts in the portal (T-1718, D-1718).
      const ended = await tx.vendorOnboardingDraft.updateMany({
        where: { AND: [{ id }, draftScope(caller), openWhere(now)] },
        data: {
          submittedAt: now,
          vendorId,
          data: {},
          linkTokenHash: null,
          linkExpiresAt: null,
        },
      });
      // Lost a race with a discard or another submit: the vendor row rolls back with this throw.
      if (ended.count !== 1) throw new ConflictException(NO_LONGER_OPEN);
    });
  }

  /**
   * Drops the typed text and the link of every draft that idled out, so an expired draft keeps no personal data
   * (D-384). Only rows that still hold something are touched. Runs on create and list; the retention job deletes the
   * emptied rows after 90 days (T-1190, D-520).
   */
  private async clearExpired(now: Date): Promise<void> {
    await clearExpiredDrafts(this.prisma, now);
  }

  private async inScope(caller: Caller, id: string): Promise<DraftRow> {
    const row = await this.prisma.vendorOnboardingDraft.findFirst({
      where: { AND: [{ id }, draftScope(caller)] },
      select: DRAFT_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  private async assertOpen(
    caller: Caller,
    id: string,
    now: Date,
  ): Promise<DraftRow> {
    const row = await this.inScope(caller, id);
    const state = stateOf(row, now);
    if (state !== 'OPEN') throw new ConflictException(NOT_OPEN[state]);
    return row;
  }

  /** Writes only while the draft is still open; losing a race with a submit, discard or expiry is a 409. */
  private async writeOpen(
    caller: Caller,
    id: string,
    now: Date,
    data: Prisma.VendorOnboardingDraftUpdateManyMutationInput,
  ): Promise<void> {
    const written = await this.prisma.vendorOnboardingDraft.updateMany({
      where: { AND: [{ id }, draftScope(caller), openWhere(now)] },
      data,
    });
    if (written.count !== 1) throw new ConflictException(NO_LONGER_OPEN);
  }

  private async settled(
    caller: Caller,
    id: string,
    now: Date,
  ): Promise<VendorDraftResponse> {
    return toResponse(await this.inScope(caller, id), now);
  }
}
