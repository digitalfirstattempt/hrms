import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isOwner, MANAGEMENT_ROLES, type VendorStatus } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  VENDOR_LOGIN_IS_STAFF_EMAIL,
  isStaffEmail,
} from '../auth/login-identity.js';
import { hashPassword } from '../auth/password.js';
import { indiaDay, toDbDate } from '../common/date-only.js';
import { vendorScope, vendorScopeSql } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { normalizePhone, type VendorAgreementState } from '@fa/shared';
import { vendorAgreementStates } from './vendor-agreement-gate.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorCoversService } from './vendor-covers.service.js';
import { VendorDocumentsService } from './vendor-documents.service.js';
import {
  assertPayoutTerms,
  mergePayoutTerms,
  namesPayoutTerms,
} from '../vendor-payouts/payout-terms.js';
import { payoutTotalsByVendor } from '../vendor-payouts/payout-totals.js';
import {
  applyCustomChanges,
  assertCustomFilter,
  assertRequiredFilled,
  customFilterWhere,
  liveFieldOf,
  normalizeCustomChanges,
  readCustomValues,
} from '../custom-fields/custom-fields.js';
import {
  hiddenFieldIds,
  liveFieldDefs,
} from '../custom-fields/custom-fields.service.js';
import type { CreateVendorDto } from './dto/create-vendor.dto.js';
import type { ListVendorsQuery, VendorSort } from './dto/list-vendors.query.js';
import type { UpdateVendorDto } from './dto/update-vendor.dto.js';
import type { VendorStatusChangeDto } from './dto/vendor-status-change.dto.js';
import type { VendorStatusChangePage } from './dto/vendor-status-change.response.js';
import type {
  CreateVendorLoginDto,
  ResetVendorLoginDto,
} from './dto/vendor-login.dto.js';
import { isAgreementMimeType } from './agreement-file.js';
import { vendorCaps } from './vendor-caps.js';
import type { VendorCapsResponse } from './dto/vendor-caps.response.js';
import type {
  VendorAgreementResponse,
  VendorPage,
  VendorResponse,
} from './dto/vendor.response.js';
import { notifyActivity } from '../common/activity-notice.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This vendor was not found.';
/** A new vendor starts with no payout terms; a create body is merged over this. */
const NO_PAYOUT_TERMS = {
  payoutKind: null,
  payoutBasisPoints: null,
  payoutFlatPaise: null,
  payoutDays: null,
} as const;
const MUST_REINSTATE =
  'This vendor is suspended. Reinstate it before you change its status.';
const ALREADY_SUSPENDED = 'This vendor is already suspended.';
const NOT_SUSPENDED = 'This vendor is not suspended.';
const CHANGED =
  'This vendor was changed by someone else. Reload and try again.';
export const EMAIL_REGISTERED =
  'A vendor with this email is already registered.';
export const LOGIN_EXISTS = 'This vendor already has a portal login.';
export const NO_LOGIN = 'This vendor has no portal login yet.';
export const LOGIN_EMAIL_TAKEN =
  'Another vendor already signs in with this email.';

/** The fields of `VendorResponse`. Never select `passwordHash`. */
const VENDOR_SELECT = {
  id: true,
  code: true,
  name: true,
  city: true,
  contactName: true,
  contactPhone: true,
  contactEmail: true,
  gstin: true,
  payoutTerms: true,
  payoutKind: true,
  payoutBasisPoints: true,
  payoutFlatPaise: true,
  payoutDays: true,
  replacementDays: true,
  specialties: true,
  preferredCities: true,
  sourcingCapacity: true,
  maxActiveJobs: true,
  maxOpenPerJob: true,
  agreementFileName: true,
  agreementMimeType: true,
  agreementSizeBytes: true,
  agreementUploadedAt: true,
  status: true,
  vendorType: true,
  registrationSource: true,
  alternatePhone: true,
  registeredAddress: true,
  baseState: true,
  basePin: true,
  workingLocations: {
    select: { city: true, state: true },
    orderBy: [{ city: 'asc' }, { state: 'asc' }],
  },
  verificationStatus: true,
  customFields: true,
  /** The latest suspension; shown only while the vendor is suspended (T-854). */
  statusChanges: {
    where: { toStatus: 'SUSPENDED' },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: {
      reason: true,
      fromStatus: true,
      createdAt: true,
      changedBy: { select: PERSON_SELECT },
    },
  },
  owner: { select: PERSON_SELECT },
  /** The recruiter the vendor is mapped to (T-1902). */
  recruiter: { select: PERSON_SELECT },
  _count: { select: { candidates: { where: { archivedAt: null } } } },
  /** Only the main login is the staff-facing "portal login"; seats are the vendor's own (T-886, D-369). */
  logins: {
    where: { isMain: true },
    take: 1,
    select: { email: true, createdAt: true },
  },
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.VendorSelect;

type VendorRow = Prisma.VendorGetPayload<{ select: typeof VENDOR_SELECT }>;

/** What is owed to and paid to each vendor (`payoutTotalsByVendor`); a vendor with no payout has no entry. */
type PayoutTotals = Awaited<ReturnType<typeof payoutTotalsByVendor>>;

/** The documents due for review or expired on `today` (`dueOn` is never later than an expiry day). */
function dueDocuments(today: string): Prisma.VendorDocumentWhereInput {
  return { dueOn: { lte: toDbDate(today) } };
}

/** How many documents are due for each vendor; a vendor with none has no entry. */
async function dueCountsByVendor(
  prisma: PrismaService,
  vendorIds: string[],
  today: string,
): Promise<Map<string, number>> {
  if (vendorIds.length === 0) return new Map();
  const rows = await prisma.vendorDocument.groupBy({
    by: ['vendorId'],
    where: { vendorId: { in: vendorIds }, ...dueDocuments(today) },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.vendorId, row._count._all]));
}

/** Document requests with a file waiting for staff: the vendor sent it and nobody has accepted or corrected it (T-1011). */
const FILE_WAITING: Prisma.VendorDocumentRequestWhereInput = {
  status: 'SUBMITTED',
};

/** How many requests wait on staff's review for each vendor, in one grouped query for the page; a vendor with none has no entry (T-1011, D-571). */
async function filesWaitingByVendor(
  prisma: PrismaService,
  vendorIds: string[],
): Promise<Map<string, number>> {
  if (vendorIds.length === 0) return new Map();
  const rows = await prisma.vendorDocumentRequest.groupBy({
    by: ['vendorId'],
    where: { vendorId: { in: vendorIds }, ...FILE_WAITING },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.vendorId, row._count._all]));
}

const ORDER_BY: Record<VendorSort, Prisma.VendorOrderByWithRelationInput> = {
  name: { name: 'asc' },
  '-name': { name: 'desc' },
  code: { code: 'asc' },
  '-code': { code: 'desc' },
  createdAt: { createdAt: 'asc' },
  '-createdAt': { createdAt: 'desc' },
};

/** The Prisma `orderBy` of an allow-listed `sort` value. */
export function vendorOrderBy(
  sort: VendorSort,
): Prisma.VendorOrderByWithRelationInput {
  return ORDER_BY[sort];
}

/** The vendor list's filters, shared by the list and the performance page (T-703, T-707). */
export type VendorFilters = Pick<
  ListVendorsQuery,
  'q' | 'status' | 'ownerId' | 'recruiterId' | 'unmapped'
>;

/**
 * The `where` of the vendor list: the caller's scope, not archived, and the query's filters.
 * The performance page (T-707) needs the same rows in SQL: `vendorListSql` below writes this
 * filter out; change both together (e2e compares their rows).
 */
export function vendorListWhere(
  caller: Caller,
  query: VendorFilters,
): Prisma.VendorWhereInput {
  const filters: Prisma.VendorWhereInput[] = [
    vendorScope(caller),
    { archivedAt: null },
  ];
  if (query.status) filters.push({ status: query.status });
  if (query.ownerId) filters.push({ ownerId: query.ownerId });
  if (query.recruiterId) filters.push({ recruiterId: query.recruiterId });
  if (query.unmapped) filters.push({ recruiterId: null });
  if (query.q) {
    const contains = { contains: query.q, mode: 'insensitive' } as const;
    const match: Prisma.VendorWhereInput[] = [
      { name: contains },
      { city: contains },
      { contactName: contains },
      { contactEmail: contains },
      { gstin: contains },
    ];
    const digits = phoneDigits(query.q);
    if (digits !== null) match.push({ contactPhone: { contains: digits } });
    const code = parseVendorCode(query.q);
    if (code !== null) match.push({ code });
    filters.push({ OR: match });
  }
  return { AND: filters };
}

/**
 * `vendorListWhere` as a SQL condition on the `vendors` table's own columns (T-707, D-071), for the
 * performance page, whose sort by a computed number Prisma cannot write. Prisma's `contains` does
 * not escape `%` or `_`, and neither does this, so a search matches the same rows in both.
 */
export function vendorListSql(
  caller: Caller,
  query: VendorFilters,
): Prisma.Sql {
  const filters = [vendorScopeSql(caller), Prisma.sql`"archivedAt" IS NULL`];
  if (query.status) filters.push(Prisma.sql`"status"::text = ${query.status}`);
  if (query.ownerId) filters.push(Prisma.sql`"ownerId" = ${query.ownerId}`);
  if (query.recruiterId) {
    filters.push(Prisma.sql`"recruiterId" = ${query.recruiterId}`);
  }
  if (query.unmapped) filters.push(Prisma.sql`"recruiterId" IS NULL`);
  if (query.q) {
    const contains = `%${query.q}%`;
    const match = [
      Prisma.sql`"name" ILIKE ${contains}`,
      Prisma.sql`"city" ILIKE ${contains}`,
      Prisma.sql`"contactName" ILIKE ${contains}`,
      Prisma.sql`"contactEmail" ILIKE ${contains}`,
      Prisma.sql`"gstin" ILIKE ${contains}`,
    ];
    const digits = phoneDigits(query.q);
    if (digits !== null) {
      match.push(Prisma.sql`"contactPhone" LIKE ${`%${digits}%`}`);
    }
    const code = parseVendorCode(query.q);
    if (code !== null) match.push(Prisma.sql`"code" = ${code}`);
    filters.push(Prisma.sql`(${Prisma.join(match, ' OR ')})`);
  }
  return Prisma.join(filters, ' AND ');
}

/**
 * The digits to look up in the contact phone when `q` looks like a phone number (at least 3 digits,
 * only phone punctuation), else `null`. `+91 98765-43210` is looked up in its stored form.
 */
function phoneDigits(q: string): string | null {
  const digits = normalizePhone(q) ?? q.replace(/\D/g, '');
  return digits.length >= 3 && /^[\d\s()+.-]+$/.test(q) ? digits : null;
}

/** `VEN-0001`, `ven 12`, `0001` or `12` → the code number; anything else → `null`. */
export function parseVendorCode(q: string): number | null {
  const match = /^(?:VEN[-\s]?)?(\d{1,9})$/i.exec(q);
  return match ? Number(match[1]) : null;
}

/**
 * The manager to store, by the caller's role (like clients, D-016): the Owner names any active
 * Manager or themselves, and manages the vendor themselves when they name no one on create; a
 * Manager manages their own vendors and may not name someone else. `requested` is the body's
 * `ownerId`; `current` is the stored one on update.
 */
export function ownerIdFor(
  caller: Caller,
  requested: string | undefined,
  current?: string,
): string {
  if (isOwner(caller.role)) return requested ?? current ?? caller.id;
  if (requested !== undefined && requested !== caller.id) {
    throw new ForbiddenException(
      'Only the Owner can give a vendor to another manager.',
    );
  }
  return caller.id;
}

function toResponse(
  row: VendorRow,
  payouts: PayoutTotals,
  due: Map<string, number>,
  waiting: Map<string, number>,
  agreementStates: Map<string, VendorAgreementState>,
): VendorResponse {
  const {
    _count,
    logins,
    statusChanges,
    archivedAt,
    createdAt,
    agreementFileName,
    agreementMimeType,
    agreementSizeBytes,
    agreementUploadedAt,
    customFields,
    ...fields
  } = row;
  // The agreement columns are all set or all null (CHECK vendors_agreement_complete).
  let agreement: VendorAgreementResponse | null = null;
  if (
    agreementFileName &&
    agreementMimeType &&
    agreementSizeBytes !== null &&
    agreementUploadedAt
  ) {
    if (!isAgreementMimeType(agreementMimeType)) {
      throw new Error(`Vendor ${row.id} has an unknown agreement type.`);
    }
    agreement = {
      fileName: agreementFileName,
      mimeType: agreementMimeType,
      sizeBytes: agreementSizeBytes,
      uploadedAt: agreementUploadedAt.toISOString(),
    };
  }
  const totals = payouts.get(row.id);
  const suspended =
    fields.status === 'SUSPENDED' ? (statusChanges[0] ?? null) : null;
  return {
    ...fields,
    customFields: readCustomValues(customFields),
    suspension: suspended && {
      reason: suspended.reason,
      previousStatus: suspended.fromStatus,
      by: suspended.changedBy,
      at: suspended.createdAt.toISOString(),
    },
    agreement,
    agreementState: agreementStates.get(row.id) ?? 'ACCEPTANCE_PENDING',
    documentsDueCount: due.get(row.id) ?? 0,
    filesWaitingCount: waiting.get(row.id) ?? 0,
    payoutDuePaise: totals?.duePaise ?? 0,
    payoutDueCount: totals?.dueCount ?? 0,
    payoutPaidPaise: totals?.paidPaise ?? 0,
    candidatesCount: _count.candidates,
    login: logins[0]
      ? {
          email: logins[0].email,
          createdAt: logins[0].createdAt.toISOString(),
        }
      : null,
    createdAt: createdAt.toISOString(),
    archivedAt: archivedAt?.toISOString() ?? null,
  };
}

/**
 * Vendors, the partner agencies (T-307, D-040). Reads follow `vendorScope`, writes need an active
 * vendor in scope (else 404). The portal login (T-701) is created and reset here, by the Owner
 * and Managers; the vendor itself signs in through `VendorPortal*` in `src/vendor-portal/`.
 */
@Injectable()
export class VendorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: VendorDocumentsService,
    private readonly covers: VendorCoversService,
  ) {}

  /** Active vendors in the caller's scope. */
  async list(caller: Caller, query: ListVendorsQuery): Promise<VendorPage> {
    const base = vendorListWhere(caller, query);
    // The specialty filter is the list's own (T-876); the performance page does not take it.
    const today = indiaDay(new Date());
    const extra: Prisma.VendorWhereInput[] = [];
    if (query.specialty) extra.push({ specialties: { has: query.specialty } });
    if (query.verification) {
      extra.push({ verificationStatus: query.verification });
    }
    if (query.reviewDue) {
      extra.push({ documents: { some: dueDocuments(today) } });
    }
    if (query.filesWaiting) {
      extra.push({ documentRequests: { some: FILE_WAITING } });
    }
    const custom = await this.customFilter(caller, query);
    if (custom) extra.push(custom);
    const where: Prisma.VendorWhereInput =
      extra.length > 0 ? { AND: [base, ...extra] } : base;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendor.findMany({
        where,
        select: VENDOR_SELECT,
        orderBy: [vendorOrderBy(query.sort), { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendor.count({ where }),
    ]);
    const ids = rows.map((row) => row.id);
    const payouts = await payoutTotalsByVendor(this.prisma, ids);
    const due = await dueCountsByVendor(this.prisma, ids, today);
    const waiting = await filesWaitingByVendor(this.prisma, ids);
    const states = await vendorAgreementStates(this.prisma, ids);
    return {
      items: await this.hide(
        caller,
        rows.map((row) => toResponse(row, payouts, due, waiting, states)),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One vendor in scope, archived or not (so links to it keep working). */
  async findOne(caller: Caller, id: string): Promise<VendorResponse> {
    const row = await this.prisma.vendor.findFirst({
      where: { AND: [{ id }, vendorScope(caller)] },
      select: VENDOR_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return this.respond(caller, row);
  }

  /** The vendor's submission caps and usage (T-880), for a vendor in the caller's scope. */
  async caps(caller: Caller, id: string): Promise<VendorCapsResponse> {
    const vendor = await this.prisma.vendor.findFirst({
      where: { AND: [{ id }, vendorScope(caller)] },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException(NOT_FOUND);
    return vendorCaps(this.prisma, id);
  }

  /**
   * Adds a vendor. `inTransaction` runs in the same transaction after the row exists, so what must
   * stand or fall with the vendor (a saved draft becoming submitted, T-875) does.
   */
  async create(
    caller: Caller,
    dto: CreateVendorDto,
    inTransaction?: (
      tx: Prisma.TransactionClient,
      vendorId: string,
    ) => Promise<void>,
  ): Promise<VendorResponse> {
    const ownerId = ownerIdFor(caller, dto.ownerId);
    await this.assertActiveManager(caller, ownerId);
    assertPayoutTerms(mergePayoutTerms(NO_PAYOUT_TERMS, dto));
    const { customFields, ...columns } = dto;
    const customDefs = customFields
      ? await liveFieldDefs(this.prisma, caller, 'VENDOR')
      : [];
    const changes = customFields
      ? normalizeCustomChanges(customDefs, customFields)
      : null;
    const customValues = changes && applyCustomChanges({}, changes);
    // The staff form sends `customFields`, even empty; then every required one must be filled (T-2425a).
    assertRequiredFilled(customDefs, customValues ?? {});
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await this.insert(tx, columns, {
        customFields: customValues,
        agencyId: caller.agencyId,
        ownerId,
        actorId: caller.id,
        source: 'STAFF',
        registrationLinkId: null,
        inTransaction,
      });
      // The Owners and the vendor's manager are told of a staff add (T-2452, D-22452).
      await notifyActivity(tx, caller, {
        kind: 'VENDOR_CREATED',
        message: (by) => `${by} added the vendor ${created.name}.`,
        userIds: [ownerId],
      });
      return created;
    });
    return this.respond(caller, row);
  }

  /**
   * A vendor that registered itself through a shared link (T-1905, D-1930). The link fixes the agency and the
   * managing staff member; the vendor starts Not submitted (T-2067, D-2290), with source SHARED_LINK. Returns only
   * the human code, nothing else of the row. `inTransaction` adds the registration's documents (T-2065).
   */
  async registerThroughLink(
    link: {
      id: string;
      agencyId: string;
      ownerId: string;
      createdById: string;
    },
    dto: CreateVendorDto,
    inTransaction?: (
      tx: Prisma.TransactionClient,
      vendorId: string,
    ) => Promise<void>,
  ): Promise<{ code: number }> {
    await this.assertActiveManager({ agencyId: link.agencyId }, link.ownerId);
    const row = await this.prisma.$transaction((tx) =>
      this.insert(tx, dto, {
        agencyId: link.agencyId,
        ownerId: link.ownerId,
        // The review log needs a staff actor: the one who issued the link.
        actorId: link.createdById,
        source: 'SHARED_LINK',
        registrationLinkId: link.id,
        inTransaction,
      }),
    );
    return { code: row.code };
  }

  /**
   * A vendor that registered itself on its agency's public page (T-2049, D-2141). The agency's Owner manages it and
   * stands as the review log's actor; it starts Not submitted (D-2290) with source PUBLIC_LINK. Returns only the human code.
   */
  async registerPublicly(
    agency: { agencyId: string; ownerId: string },
    dto: CreateVendorDto,
    inTransaction?: (
      tx: Prisma.TransactionClient,
      vendorId: string,
    ) => Promise<void>,
  ): Promise<{ code: number }> {
    const row = await this.prisma.$transaction((tx) =>
      this.insert(tx, dto, {
        agencyId: agency.agencyId,
        ownerId: agency.ownerId,
        actorId: agency.ownerId,
        source: 'PUBLIC_LINK',
        registrationLinkId: null,
        inTransaction,
      }),
    );
    return { code: row.code };
  }

  /**
   * One live vendor per contact email in an agency, compared trimmed and case-insensitively. The check and the write
   * run under a per-agency advisory lock held to the end of the transaction, so two parallel submits cannot both pass.
   * `exceptId` is the vendor being edited.
   */
  private async assertEmailFree(
    tx: Prisma.TransactionClient,
    agencyId: string,
    email: string | null | undefined,
    exceptId?: string,
  ): Promise<void> {
    const wanted = email?.trim();
    if (!wanted) return;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('vendor_email'), hashtext(${agencyId}))`;
    const taken = await tx.vendor.findFirst({
      where: {
        agencyId,
        archivedAt: null,
        contactEmail: { equals: wanted, mode: 'insensitive' },
        ...(exceptId && { id: { not: exceptId } }),
      },
      select: { id: true },
    });
    if (taken) throw new ConflictException(EMAIL_REGISTERED);
  }

  private async insert(
    tx: Prisma.TransactionClient,
    dto: Omit<CreateVendorDto, 'customFields'>,
    ctx: {
      /** Checked custom values; only a staff add carries any (the self-registration forms have no such field). */
      customFields?: Prisma.InputJsonObject | null;
      agencyId: string;
      ownerId: string;
      actorId: string;
      source: 'STAFF' | 'SHARED_LINK' | 'PUBLIC_LINK';
      registrationLinkId: string | null;
      inTransaction?: (
        tx: Prisma.TransactionClient,
        vendorId: string,
      ) => Promise<void>;
    },
  ): Promise<VendorRow> {
    await this.assertEmailFree(tx, ctx.agencyId, dto.contactEmail);
    const { workingLocations, ...fields } = dto;
    const selfRegistered = ctx.source !== 'STAFF';
    const created = await tx.vendor.create({
      data: {
        ...fields,
        ...(ctx.customFields && { customFields: ctx.customFields }),
        agencyId: ctx.agencyId,
        ownerId: ctx.ownerId,
        createdById: ctx.actorId,
        registrationSource: ctx.source,
        registrationLinkId: ctx.registrationLinkId,
        // T-2067, D-2290: a vendor that registered itself waits for its own Submit for approval; a staff add is in review at once.
        verificationStatus: selfRegistered ? 'NOT_SUBMITTED' : 'PENDING_REVIEW',
        workingLocations: workingLocations?.length
          ? {
              create: workingLocations.map(({ city, state }) => ({
                city,
                state,
              })),
            }
          : undefined,
      },
      select: VENDOR_SELECT,
    });
    if (!selfRegistered) {
      await tx.vendorVerificationEvent.create({
        data: {
          vendorId: created.id,
          kind: 'SUBMITTED',
          toStatus: 'PENDING_REVIEW',
          actorId: ctx.actorId,
        },
      });
    }
    await this.documents.ensure(tx, created.id);
    await ctx.inTransaction?.(tx, created.id);
    return created;
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateVendorDto,
  ): Promise<VendorResponse> {
    const current = await this.editable(caller, id);
    const ownerId = ownerIdFor(caller, dto.ownerId, current.ownerId);
    if (ownerId !== current.ownerId) {
      await this.assertActiveManager(caller, ownerId);
    }
    const { customFields, ...dtoColumns } = dto;
    const customDefs = customFields
      ? await liveFieldDefs(this.prisma, caller, 'VENDOR')
      : [];
    const changes = customFields
      ? normalizeCustomChanges(customDefs, customFields)
      : null;
    const row = await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. The scope check in `editable` ran before it,
      // so an Owner reassignment that landed in between is caught here (the pattern of
      // `ClientsService.update`; a vendor has no change log).
      const [before] = await tx.$queryRaw<
        {
          ownerId: string;
          status: VendorStatus;
          gstin: string | null;
          contactEmail: string | null;
          customFields: Prisma.JsonValue;
        }[]
      >`
        SELECT "ownerId", "status", "gstin", "contactEmail", "customFields" FROM "vendors"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!before) throw new NotFoundException(NOT_FOUND);
      if (before.ownerId !== current.ownerId) {
        throw new ConflictException(CHANGED);
      }
      // Merged into the values read under the lock, so two edits of different fields at once both land. An edit that
      // carries `customFields` must leave every required one filled (T-2425a).
      const customValues =
        changes && applyCustomChanges(before.customFields, changes);
      assertRequiredFilled(customDefs, customValues ?? {});
      // A suspended vendor leaves that state only by a reinstate, which is logged (T-854).
      if (before.status === 'SUSPENDED' && dto.status !== undefined) {
        throw new ConflictException(MUST_REINSTATE);
      }
      // A changed contact email must not match another live vendor of the agency.
      if (
        dto.contactEmail &&
        dto.contactEmail.trim().toLowerCase() !==
          before.contactEmail?.trim().toLowerCase()
      ) {
        await this.assertEmailFree(tx, caller.agencyId, dto.contactEmail, id);
      }
      if (namesPayoutTerms(dto)) {
        // The terms must hold together as a whole (T-702, D-100): checked against what the
        // vendor has now, under the lock, so a half-edit never reaches the CHECK.
        const stored = await tx.vendor.findUniqueOrThrow({
          where: { id },
          select: {
            payoutKind: true,
            payoutBasisPoints: true,
            payoutFlatPaise: true,
            payoutDays: true,
          },
        });
        assertPayoutTerms(mergePayoutTerms(stored, dto));
      }
      const { workingLocations, ...columns } = dtoColumns;
      if (workingLocations !== undefined) {
        await tx.vendorWorkingLocation.deleteMany({ where: { vendorId: id } });
        await tx.vendorWorkingLocation.createMany({
          data: workingLocations.map(({ city, state }) => ({
            vendorId: id,
            city,
            state,
          })),
        });
      }
      const updated = await tx.vendor.update({
        where: { id },
        data: {
          ...columns,
          ...(customValues && { customFields: customValues }),
          // Left out when the body names no manager, so a Manager's edit never writes back
          // the owner it read.
          ownerId: dto.ownerId === undefined ? undefined : ownerId,
        },
        select: VENDOR_SELECT,
      });
      // A new GSTIN makes the GST document due for review at once (T-885, D-250).
      if (dto.gstin !== undefined && dto.gstin !== before.gstin) {
        await this.documents.flagChanged(
          tx,
          id,
          'GST',
          caller.id,
          dto.gstin === null
            ? 'GSTIN removed.'
            : `GSTIN changed to ${dto.gstin}.`,
        );
      }
      return updated;
    });
    return this.respond(caller, row);
  }

  /**
   * Archives a vendor (never deletes). Its portal login stops working at once (the vendor session
   * is read fresh on every request); the candidates it submitted stay, with their vendor shown.
   * Archived in between (a second archive at once) is a 404, so the first archive's time is never
   * overwritten.
   */
  async archive(caller: Caller, id: string): Promise<VendorResponse> {
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.vendor.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      // Its recruiter covers end with it: the runner skips an archived vendor for good.
      await this.covers.endAllForArchive(tx, id);
    });
    const row = await this.prisma.vendor.findUniqueOrThrow({
      where: { id },
      select: VENDOR_SELECT,
    });
    return this.respond(caller, row);
  }

  /**
   * Suspends a vendor (T-854, D-168): its portal login stops working at once and every session it
   * held ends for good (the login's `updatedAt`, the sessions' `ver`, moves on), so a reinstate
   * does not bring an old session back. Its submissions stay. Logged with who, when, from, to and why.
   */
  async suspend(
    caller: Caller,
    id: string,
    dto: VendorStatusChangeDto,
  ): Promise<VendorResponse> {
    const current = await this.editable(caller, id);
    await this.changeStatus(current, 'SUSPENDED', dto.reason, caller.id);
    return this.findOne(caller, id);
  }

  /**
   * Lifts a suspension: the vendor goes back to the status it had when it was suspended (so an
   * Owner's On hold or Inactive is not undone by a Manager), and can sign in again only if that was
   * Active. Logged like the suspension.
   */
  async reinstate(
    caller: Caller,
    id: string,
    dto: VendorStatusChangeDto,
  ): Promise<VendorResponse> {
    const current = await this.editable(caller, id);
    await this.changeStatus(current, 'ACTIVE', dto.reason, caller.id);
    return this.findOne(caller, id);
  }

  /** The vendor's suspend and reinstate log, latest first, for a vendor in the caller's scope. */
  async statusChanges(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<VendorStatusChangePage> {
    const vendor = await this.prisma.vendor.findFirst({
      where: { AND: [{ id }, vendorScope(caller)] },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException(NOT_FOUND);
    const where = { vendorId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorStatusChange.findMany({
        where,
        select: {
          id: true,
          fromStatus: true,
          toStatus: true,
          reason: true,
          createdAt: true,
          changedBy: { select: PERSON_SELECT },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorStatusChange.count({ where }),
    ]);
    return {
      items: rows.map(({ createdAt, ...row }) => ({
        ...row,
        createdAt: createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Gives an active vendor in scope its portal login. One per vendor; the email is unique. */
  async createLogin(
    caller: Caller,
    id: string,
    dto: CreateVendorLoginDto,
  ): Promise<VendorResponse> {
    await this.editable(caller, id);
    // One login, one principal (T-706, D-080).
    if (await isStaffEmail(this.prisma, dto.email)) {
      throw new ConflictException(VENDOR_LOGIN_IS_STAFF_EMAIL);
    }
    const existing = await this.prisma.vendorUser.findFirst({
      where: { OR: [{ vendorId: id, isMain: true }, { email: dto.email }] },
      select: { vendorId: true, isMain: true },
    });
    if (existing) {
      throw new ConflictException(
        existing.vendorId === id && existing.isMain
          ? LOGIN_EXISTS
          : LOGIN_EMAIL_TAKEN,
      );
    }
    const passwordHash = await hashPassword(dto.password);
    try {
      await this.prisma.vendorUser.create({
        data: {
          vendorId: id,
          email: dto.email,
          passwordHash,
          isMain: true,
          createdById: caller.id,
        },
        select: { id: true },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Lost a race for the vendor's one login or for the email.
      const taken = await this.prisma.vendorUser.findFirst({
        where: { vendorId: id, isMain: true },
        select: { id: true },
      });
      throw new ConflictException(taken ? LOGIN_EXISTS : LOGIN_EMAIL_TAKEN);
    }
    return this.findOne(caller, id);
  }

  /**
   * Sets a new password on the vendor's login. Open sessions of that login stop working: the
   * session token carries the login's `updatedAt`, which this write changes (`VendorAuthService`).
   */
  async resetLogin(
    caller: Caller,
    id: string,
    dto: ResetVendorLoginDto,
  ): Promise<VendorResponse> {
    await this.editable(caller, id);
    const passwordHash = await hashPassword(dto.password);
    const result = await this.prisma.vendorUser.updateMany({
      where: { vendorId: id, isMain: true },
      data: { passwordHash },
    });
    if (result.count === 0) throw new NotFoundException(NO_LOGIN);
    return this.findOne(caller, id);
  }

  /**
   * Suspends a vendor (`to` `SUSPENDED`) or reinstates it (`to` `ACTIVE` means "back to the status before") and writes the log row, under a row lock:
   * a second suspend (or reinstate) at once is a 409, never a duplicate row.
   */
  private async changeStatus(
    { id, ownerId }: { id: string; ownerId: string },
    to: 'SUSPENDED' | 'ACTIVE',
    reason: string,
    changedById: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const [before] = await tx.$queryRaw<
        { status: VendorStatus; ownerId: string }[]
      >`
        SELECT "status", "ownerId" FROM "vendors"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!before) throw new NotFoundException(NOT_FOUND);
      // Scope was checked before the lock: an Owner's reassignment in between is a 409.
      if (before.ownerId !== ownerId) throw new ConflictException(CHANGED);
      const suspended = before.status === 'SUSPENDED';
      if (to === 'SUSPENDED' && suspended) {
        throw new ConflictException(ALREADY_SUSPENDED);
      }
      if (to === 'ACTIVE' && !suspended) {
        throw new ConflictException(NOT_SUSPENDED);
      }
      // Back to where the vendor was before the suspension (never `SUSPENDED` itself).
      const target =
        to === 'SUSPENDED'
          ? to
          : ((
              await tx.vendorStatusChange.findFirst({
                where: { vendorId: id, toStatus: 'SUSPENDED' },
                orderBy: { createdAt: 'desc' },
                select: { fromStatus: true },
              })
            )?.fromStatus ?? 'ACTIVE');
      await tx.vendor.update({ where: { id }, data: { status: target } });
      await tx.vendorStatusChange.create({
        data: {
          vendorId: id,
          fromStatus: before.status,
          toStatus: target,
          reason,
          changedById,
        },
      });
      if (to === 'SUSPENDED') {
        await tx.vendorUser.updateMany({
          where: { vendorId: id },
          data: { updatedAt: new Date() },
        });
      }
    });
  }

  /** The response of one vendor row, with what is owed and paid to it, and without the custom values hidden from the caller. */
  private async respond(
    caller: Caller,
    row: VendorRow,
  ): Promise<VendorResponse> {
    const today = indiaDay(new Date());
    const response = toResponse(
      row,
      await payoutTotalsByVendor(this.prisma, [row.id]),
      await dueCountsByVendor(this.prisma, [row.id], today),
      await filesWaitingByVendor(this.prisma, [row.id]),
      await vendorAgreementStates(this.prisma, [row.id]),
    );
    return (await this.hide(caller, [response]))[0];
  }

  /** Drops the values of custom fields hidden from the caller's role (T-2423, D-22407); the Owner keeps every value. */
  private async hide(
    caller: Caller,
    items: VendorResponse[],
  ): Promise<VendorResponse[]> {
    if (!caller.role || caller.role === 'BOSS') return items;
    const hidden = await hiddenFieldIds(
      this.prisma,
      caller.agencyId,
      caller.role,
      'VENDOR',
    );
    if (hidden.size === 0) return items;
    return items.map((item) => ({
      ...item,
      customFields: Object.fromEntries(
        Object.entries(item.customFields).filter(([id]) => !hidden.has(id)),
      ),
    }));
  }

  /**
   * The `where` of the list's custom field filter (T-2427, D-22407), or null without one. Only a live vendor field of
   * the caller's agency that the role may see can be named: a hidden, archived or foreign one is a 400, so the filter
   * never tells a role what a field it cannot see holds.
   */
  private async customFilter(
    caller: Caller,
    query: Pick<ListVendorsQuery, 'customField' | 'customValue'>,
  ): Promise<Prisma.VendorWhereInput | null> {
    assertCustomFilter(query);
    if (!query.customField || !query.customValue) return null;
    const defs = await liveFieldDefs(this.prisma, caller, 'VENDOR');
    return customFilterWhere(
      liveFieldOf(defs, query.customField, 'customField'),
      query.customValue,
    );
  }

  /** An active vendor in the caller's scope, or 404. Writes start here. */
  private async editable(caller: Caller, id: string) {
    const row = await this.prisma.vendor.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, vendorScope(caller)] },
      select: { id: true, ownerId: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  /** A vendor is managed by an active Manager or the Owner. */
  private async assertActiveManager(
    caller: Pick<Caller, 'agencyId'>,
    id: string,
  ) {
    const manager = await this.prisma.user.findFirst({
      where: {
        id,
        ...inAgency(caller),
        role: { in: [...MANAGEMENT_ROLES] },
        archivedAt: null,
      },
      select: { id: true },
    });
    if (!manager) {
      throw new BadRequestException(
        'Choose an active manager or the Owner to manage this vendor.',
      );
    }
  }
}
