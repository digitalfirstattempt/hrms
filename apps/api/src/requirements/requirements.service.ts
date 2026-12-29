import { inAgency } from '../common/agency.js';
import {
  applyLinkPath,
  canManageJobApplications,
  CLIENT_CUSTOM_FIELDS_MAX,
  CLIENT_NOT_APPROVED_FOR_REQUIREMENT,
  canSeeRequirementFee,
  canSeeRequirementHistory,
  canSeeRequirementTerms,
  canDecideRequirementCommercial,
  type RequirementApprovalStatus,
  type RequirementCommercialStatus,
  isOwner,
  MANAGER_ASSIGNABLE_ROLES,
  needsStatusApproval,
  type RequirementPriority,
  type RequirementStatus,
  VENDOR_NOT_APPROVED_MESSAGE,
} from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  applyCustomChanges,
  assertCustomFilter,
  assertRequiredFilled,
  customFilterWhere,
  liveFieldOf,
  normalizeCustomChanges,
  readCustomValues,
  type CustomChanges,
} from '../custom-fields/custom-fields.js';
import {
  hiddenFieldIds,
  liveFieldDefs,
} from '../custom-fields/custom-fields.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  clientScope,
  requirementScope,
  userEditScope,
  vendorScope,
} from '../common/data-scope.js';
import { indiaDay } from '../common/date-only.js';
import { billingTermsFor } from '../clients/billing-terms.js';
import { createNotifications } from '../common/create-notifications.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { clearOverridesOnPublication } from '../vendor-visibility/clear-overrides.js';
import { clearPayoutTermIn } from './requirement-payout-terms.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { newApplyToken } from '../job-applications/apply-token.js';
import { applyFilledRule, JOINED_LIVE } from './filled-rule.js';
import {
  positionCountsByRequirement,
  positionScope,
} from './position-counts.js';
import type { AssignmentChangePage } from './dto/assignment-change.response.js';
import type { AssignRequirementDto } from './dto/assign-requirement.dto.js';
import type {
  BulkAssignRequirementDto,
  BulkUnassignRequirementDto,
} from './dto/bulk-assign-requirement.dto.js';
import type {
  BulkAssignRequirementResponse,
  BulkUnassignRequirementResponse,
} from './dto/bulk-assign-requirement.response.js';
import { assertVendorApproved } from '../vendors/vendor-verification.service.js';
import type { CreateRequirementDto } from './dto/create-requirement.dto.js';
import type { ListRequirementsQuery } from './dto/list-requirements.query.js';
import type { RequirementChangePage } from './dto/requirement-change.response.js';
import type {
  RequirementPage,
  RequirementPaymentTermsResponse,
  RequirementResponse,
} from './dto/requirement.response.js';
import type { RejectRequirementDto } from './dto/reject-requirement.dto.js';
import type { SetVendorPublicationDto } from './dto/set-vendor-publication.dto.js';
import type { UpdateRequirementDto } from './dto/update-requirement.dto.js';
import type { RequirementCommercialChangePage } from './dto/requirement-commercial-change.response.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { paymentTermsFor } from '../invoices/expected-invoice.js';
import { overrideHeldBy, slabsOf } from '../invoices/rate-snapshot.js';
import {
  askOverrideApproval,
  cleanSlabs,
  FEE_OVERRIDE_SELECT,
  type FeeOverride,
  hasOverride,
  overrideOf,
  overrideStateOf,
  recordOverrideStep,
  sameOverride,
  slabsError,
  slabsJson,
  statusAfterEdit,
} from './requirement-commercial.js';
import { notifyActivity } from '../common/activity-notice.js';
import {
  CLIENT_CUSTOM_FIELD_ORDER,
  CLIENT_CUSTOM_FIELD_SELECT,
} from '../clients/client-custom-field-select.js';
import { audienceIds } from '../common/notification-audience.js';

/** `name` words the approval notice; a caller without one (a job) is named "Someone". */
type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'> & {
  name?: string;
};

function proposer(caller: Caller) {
  return {
    id: caller.id,
    name: caller.name ?? 'Someone',
    agencyId: caller.agencyId,
  };
}

const OVERRIDE_NOT_PENDING =
  'The fee terms of this requirement are not waiting for approval.';
const OWN_OVERRIDE = 'Someone else must approve fee terms you set.';

/**
 * Most people on one requirement (D-015). Assigning past it is refused, so the nested
 * assignment list in every response is bounded and never cut short.
 */
export const MAX_ASSIGNEES = 50;

export const NOT_FOUND = 'This requirement was not found.';

const ALREADY_ASSIGNED = 'This person is already assigned to this requirement.';
const ALREADY_PUBLISHED =
  'This requirement is already published to all vendors.';
const NOT_APPROVED =
  'Get this requirement approved before you publish it to vendors.';
const NOT_SUBMITTABLE =
  'Only a requirement that is not submitted or was rejected can be submitted for approval.';
const NOT_PENDING = 'This requirement is not waiting for approval.';
const OWN_REQUEST = 'Someone else must decide a requirement you submitted.';
const NOT_PUBLISHED = 'This requirement is not published to all vendors.';
const NEEDS_OWNER_APPROVAL =
  'Putting a requirement on hold or closing it needs the Owner to approve. Send a request with a reason.';

const STAFF_SELECT = {
  select: { id: true, name: true, role: true },
} as const;

/**
 * The fields of `RequirementResponse` every role may read. `feePaise` is added per caller by
 * `requirementSelect`.
 */
const REQUIREMENT_SELECT = {
  id: true,
  code: true,
  title: true,
  openings: true,
  status: true,
  priority: true,
  filledRule: true,
  autoReopen: true,
  autoStatusAt: true,
  publishedToVendors: true,
  applyToken: true,
  approvalStatus: true,
  approvalNote: true,
  // Who asked last, for `approvalAskedByMe` (T-2567): the rule that refuses their own approval reads the same row.
  approvalChanges: {
    where: { toStatus: 'PENDING' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: { changedById: true },
  },
  _count: { select: { submissions: { where: JOINED_LIVE } } },
  location: true,
  description: true,
  experienceMinYears: true,
  experienceMaxYears: true,
  salaryMinPaise: true,
  salaryMaxPaise: true,
  salaryBasis: true,
  showClientName: true,
  qualification: true,
  ageMin: true,
  ageMax: true,
  gender: true,
  industry: true,
  customFields: true,
  // The JD file's details (T-2151, FLOW-012); never the storage key.
  jdFileName: true,
  jdFileMimeType: true,
  jdFileSizeBytes: true,
  jdFileUploadedAt: true,
  createdAt: true,
  archivedAt: true,
  archivedBy: STAFF_SELECT,
  client: {
    select: {
      id: true,
      code: true,
      name: true,
      requiredSubmissionFields: true,
    },
  },
  assignments: {
    select: { createdAt: true, user: STAFF_SELECT, assignedBy: STAFF_SELECT },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: MAX_ASSIGNEES,
  },
} satisfies Prisma.RequirementSelect;

/**
 * What this caller may read about a requirement: `REQUIREMENT_SELECT`, plus `feePaise` for
 * `REQUIREMENT_FEE_ROLES` only (T-206, D-022), and the terms (payment days, the client's credit days,
 * replacement days) for `REQUIREMENT_TERMS_ROLES` (T-2477, D-22475 line 8). Not selected means the key
 * is absent from the response. Every requirement response uses it.
 */
export function requirementSelect(caller: Pick<Caller, 'role'>) {
  const fee = canSeeRequirementFee(caller.role);
  const terms = canSeeRequirementTerms(caller.role);
  return {
    ...REQUIREMENT_SELECT,
    // The client's sourcing fee and the basis it is a share of (T-2321): fee roles only, like the fee.
    client: {
      select: {
        id: true,
        code: true,
        name: true,
        // What the client requires of a candidate before a submission (T-2322): every role, read-only.
        requiredSubmissionFields: true,
        // The client's own questions asked when a candidate is put forward (T-2457, D-22457): live ones, form order.
        submissionCustomFields: {
          where: { archivedAt: null },
          select: CLIENT_CUSTOM_FIELD_SELECT,
          orderBy: CLIENT_CUSTOM_FIELD_ORDER,
          take: CLIENT_CUSTOM_FIELDS_MAX,
        },
        sourcingFeePaise: fee,
        sourcingFeeBasisPoints: fee,
        sourcingFeeCtcBasis: fee,
        feeCtcBasis: fee,
        // The client's credit days, the fallback of the job's payment terms (T-2466): every reader, like the terms (T-2477).
        creditDays: terms,
      },
    },
    feePaise: fee,
    feePercentBp: fee,
    // The rest of the fee override and its approval (T-2151, D-2451): fee roles only, like the fee.
    feeCtcBasis: fee,
    feeSlabs: fee,
    // Read for the terms roles too, to tell which payment days are in force (T-2508); `toResponse` sends the status itself
    // to fee roles only.
    commercialStatus: terms,
    commercialNote: fee,
    // The requirement's terms (T-2477, D-22475 line 8): every role that reads the requirement sees its payment days
    // and replacement days. Writes stay with fee roles (`assertCommercialsAllowed`); a Team Lead asks (T-1746).
    paymentTermsDays: terms,
    replacementDays: terms,
  } satisfies Prisma.RequirementSelect;
}

type RequirementRow = Prisma.RequirementGetPayload<{
  select: ReturnType<typeof requirementSelect>;
}>;

/**
 * What a role may know of the job's own terms (T-2508, D-22508f): their approval and state for fee roles; for the terms
 * roles only the job's payment days when billing does not use them yet. The days in force are `paymentTermsOf`.
 */
function overrideFacts(
  row: RequirementRow,
  caller: Pick<Caller, 'role'>,
): Pick<RequirementResponse, 'commercialStatus' | 'overrideState'> {
  if (!canSeeRequirementFee(caller.role)) return {};
  return {
    commercialStatus: row.commercialStatus,
    overrideState: overrideStateOf({ ...row, ...overrideOf(row) }),
  };
}

/** The payment days in force of a requirement, and its own days while they are held (T-2508, D-22508f). */
function paymentTermsOf(
  row: RequirementRow,
  defaultDueDays: number,
): RequirementPaymentTermsResponse {
  const heldBy = row.paymentTermsDays === null ? null : overrideHeldBy(row);
  return {
    ...paymentTermsFor(
      heldBy === null ? row.paymentTermsDays : null,
      row.client.creditDays,
      defaultDueDays,
    ),
    heldDays: heldBy === null ? null : row.paymentTermsDays,
    heldBy,
  };
}

function toResponse(
  row: RequirementRow,
  caller: Pick<Caller, 'id' | 'role'>,
  /** The agency's `invoices.defaultDueDays`. */
  defaultDueDays: number,
): RequirementResponse {
  const {
    applyToken,
    assignments,
    createdAt,
    archivedAt,
    autoStatusAt,
    _count,
    feeSlabs,
    jdFileName,
    jdFileMimeType,
    jdFileSizeBytes,
    jdFileUploadedAt,
    customFields,
    commercialStatus: _commercialStatus,
    approvalChanges,
    ...fields
  } = row;
  return {
    ...fields,
    approvalAskedByMe:
      row.approvalStatus === 'PENDING' &&
      approvalChanges[0]?.changedById === caller.id,
    ...overrideFacts(row, caller),
    ...(canSeeRequirementTerms(caller.role)
      ? { paymentTerms: paymentTermsOf(row, defaultDueDays) }
      : {}),
    customFields: readCustomValues(customFields),
    // Absent for roles that do not read the fee (the key is not selected), like `feePaise`.
    ...(feeSlabs === undefined ? {} : { feeSlabs: slabsOf(feeSlabs) }),
    jdFile:
      jdFileName && jdFileMimeType && jdFileSizeBytes && jdFileUploadedAt
        ? {
            fileName: jdFileName,
            mimeType: jdFileMimeType,
            sizeBytes: jdFileSizeBytes,
            uploadedAt: jdFileUploadedAt.toISOString(),
          }
        : null,
    publishedOnWebsite: applyToken !== null,
    applyPath:
      applyToken !== null && canManageJobApplications(caller.role)
        ? applyLinkPath(applyToken)
        : null,
    autoStatus: autoStatusAt !== null,
    joinedCount: _count.submissions,
    assignments: assignments.map((a) => ({
      user: a.user,
      assignedBy: a.assignedBy,
      assignedAt: a.createdAt.toISOString(),
    })),
    createdAt: createdAt.toISOString(),
    archivedAt: archivedAt?.toISOString() ?? null,
  };
}

/** A range whose minimum is above its maximum (T-1643); the DB CHECK is the backstop. */
export function assertJdRanges(v: {
  experienceMinYears?: number | null;
  experienceMaxYears?: number | null;
  salaryMinPaise?: number | null;
  salaryMaxPaise?: number | null;
  ageMin?: number | null;
  ageMax?: number | null;
}): void {
  const pairs: [
    number | null | undefined,
    number | null | undefined,
    string,
  ][] = [
    [v.experienceMinYears, v.experienceMaxYears, 'experience'],
    [v.salaryMinPaise, v.salaryMaxPaise, 'salary'],
    [v.ageMin, v.ageMax, 'age'],
  ];
  for (const [min, max, name] of pairs) {
    if (min != null && max != null && min > max) {
      throw new BadRequestException(
        `The minimum ${name} cannot be above the maximum.`,
      );
    }
  }
}

/** Publishing on the website makes or ends an apply link: Owner and Manager only, like the apply-link panel (T-1739). */
function assertMayPublish(
  caller: Pick<Caller, 'role'>,
  dto: { publishOnWebsite?: boolean },
): void {
  if (
    dto.publishOnWebsite !== undefined &&
    !canManageJobApplications(caller.role)
  ) {
    throw new ForbiddenException('You do not have permission to do this.');
  }
}

/** Commercials of a JD are for the fee roles only, like the fee (T-1643, D-022; the override fields of T-2151 too). */
function assertCommercialsAllowed(
  caller: Pick<Caller, 'role'>,
  dto: Pick<
    CreateRequirementDto,
    | 'feePercentBp'
    | 'replacementDays'
    | 'feeCtcBasis'
    | 'feeSlabs'
    | 'paymentTermsDays'
  >,
): void {
  if (
    !canSeeRequirementFee(caller.role) &&
    (dto.feePercentBp !== undefined ||
      dto.replacementDays !== undefined ||
      dto.feeCtcBasis !== undefined ||
      dto.feeSlabs !== undefined ||
      dto.paymentTermsDays !== undefined)
  ) {
    throw new ForbiddenException('You do not have permission to do this.');
  }
  const error = slabsError(cleanSlabs(dto.feeSlabs));
  if (error) throw new BadRequestException(error);
}

/**
 * Who the caller may put on, or take off, a requirement (D-015): always a team lead or
 * recruiter. Owner: any of them. Manager: those in their own reporting chain
 * (`userEditScope`). TL: themselves and their direct reports, inside their agency. Anyone else: nobody.
 * Assigning also needs the person to be active; removing does not.
 */
export function assignableScope(caller: Caller): Prisma.UserWhereInput {
  const staff: Prisma.UserWhereInput = {
    role: { in: [...MANAGER_ASSIGNABLE_ROLES] },
  };
  switch (caller.role) {
    case 'BOSS':
      return { AND: [staff, inAgency(caller)] };
    case 'MANAGER':
      return { AND: [staff, userEditScope(caller)] };
    case 'TL':
      return {
        AND: [
          staff,
          inAgency(caller),
          { OR: [{ id: caller.id }, { reportsToId: caller.id }] },
        ],
      };
    default:
      return { id: { in: [] } };
  }
}

const NOTHING_CHOSEN = 'Choose at least one person or vendor.';
const VENDOR_UNAVAILABLE = 'Choose an active vendor you manage.';
const BULK_RACE =
  'Someone changed who is on this requirement at the same time. Try again.';

/**
 * A refused bulk send (T-2445): the validation-error shape (`message` list, `fields`) plus a `code` and the refused
 * `ids`, so the web can name them. Thrown before any write.
 */
function bulkRefusal(
  sentence: string,
  code: string,
  field: 'userIds' | 'vendorIds',
  ids: string[],
): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    message: [sentence],
    error: 'Bad Request',
    code,
    ids,
    fields: { [field]: [sentence] },
  });
}

/** The 400 sentence when the chosen person is outside `assignableScope`. */
function notAssignable(caller: Caller): string {
  switch (caller.role) {
    case 'MANAGER':
      return 'Choose an active team lead or recruiter from your own team.';
    case 'TL':
      return 'Choose yourself or one of your active recruiters.';
    default:
      return 'Choose an active team lead or recruiter.';
  }
}

@Injectable()
export class RequirementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  /** Requirements in the caller's scope, newest first. Archived ones are left out. */
  async list(
    caller: Caller,
    query: ListRequirementsQuery,
  ): Promise<RequirementPage> {
    const filters: Prisma.RequirementWhereInput[] = [
      requirementScope(caller),
      { archivedAt: null },
    ];
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.status) filters.push({ status: query.status });
    if (query.priority) filters.push({ priority: query.priority });
    if (query.approval) filters.push({ approvalStatus: query.approval });
    if (query.location) {
      filters.push({
        location: { contains: query.location, mode: 'insensitive' },
      });
    }
    if (query.assigneeId) {
      filters.push({ assignments: { some: { userId: query.assigneeId } } });
    }
    assertCustomFilter(query);
    if (query.customField && query.customValue) {
      const defs = await liveFieldDefs(this.prisma, caller, 'REQUIREMENT');
      filters.push(
        customFilterWhere(
          liveFieldOf(defs, query.customField, 'customField'),
          query.customValue,
        ),
      );
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { title: contains },
          { client: { name: contains } },
          { location: contains },
        ],
      });
    }
    const where: Prisma.RequirementWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirement.findMany({
        where,
        select: requirementSelect(caller),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirement.count({ where }),
    ]);
    return {
      items: await this.withCounts(
        caller,
        await this.shape(this.prisma, caller, rows),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One requirement in the caller's scope, archived or not; 404 otherwise. */
  async findOne(caller: Caller, id: string): Promise<RequirementResponse> {
    const row = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller)] },
      select: requirementSelect(caller),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const [one] = await this.shape(this.prisma, caller, [row]);
    return (await this.withCounts(caller, [one]))[0];
  }

  /**
   * Adds the per-position candidate counts (T-2466, D-22466) with one grouped query for the whole page (no N+1): live
   * submissions of these requirements in the caller's submission scope, so a Recruiter counts only their own.
   */
  private async withCounts(
    caller: Caller,
    items: RequirementResponse[],
  ): Promise<RequirementResponse[]> {
    if (items.length === 0) return items;
    const ids = items.map((i) => i.id);
    const groups = await this.prisma.submission.groupBy({
      by: ['requirementId', 'stage', 'postInterviewStatus'],
      where: {
        AND: [
          { requirementId: { in: ids } },
          // The same scope term as every list opened from a count (T-2493).
          ...positionScope(caller),
        ],
      },
      _count: { _all: true },
      orderBy: [
        { requirementId: 'asc' },
        { stage: 'asc' },
        { postInterviewStatus: 'asc' },
      ],
    });
    const counts = positionCountsByRequirement(ids, groups);
    return items.map((item) => ({ ...item, counts: counts.get(item.id) }));
  }

  /** Adds the terms billing uses for each client (`billingTermsFor`, T-2507), for the fee roles only, like the fee. */
  private async withClientTerms(
    db: Pick<
      Prisma.TransactionClient,
      'client' | 'clientFeeRevision' | 'clientAgreement'
    >,
    caller: Caller,
    items: RequirementResponse[],
  ): Promise<RequirementResponse[]> {
    if (!canSeeRequirementFee(caller.role)) return items;
    const terms = await billingTermsFor(
      db,
      items.map((item) => item.client.id),
      indiaDay(new Date()),
    );
    return items.map((item) => ({
      ...item,
      client: {
        ...item.client,
        billingTerms: terms.get(item.client.id) ?? null,
      },
    }));
  }

  /**
   * Rows as this caller may read them: the payment days in force (the agency default read once, T-2508), the client's fee
   * terms, and no value of a custom field hidden from the caller's role (T-2422, D-22407; the Owner keeps every value).
   */
  private async shape(
    db: Pick<
      Prisma.TransactionClient,
      'customField' | 'client' | 'clientFeeRevision' | 'clientAgreement'
    >,
    caller: Caller,
    rows: RequirementRow[],
  ): Promise<RequirementResponse[]> {
    const defaultDueDays = await this.settings.get(
      'invoices.defaultDueDays',
      caller.agencyId,
    );
    const items = rows.map((row) => toResponse(row, caller, defaultDueDays));
    const hidden = await hiddenFieldIds(
      db,
      caller.agencyId,
      caller.role,
      'REQUIREMENT',
    );
    const priced = await this.withClientTerms(db, caller, items);
    if (hidden.size === 0) return priced;
    return priced.map((item) => ({
      ...item,
      customFields: Object.fromEntries(
        Object.entries(item.customFields).filter(([id]) => !hidden.has(id)),
      ),
    }));
  }

  /**
   * Field ids whose stored value `changes` alters; ids only, never a value (D-22407, D-22422).
   */
  private changedCustomIds(
    stored: Prisma.JsonValue,
    changes: CustomChanges,
  ): string[] {
    const before = readCustomValues(stored);
    return Object.entries(changes)
      .filter(
        ([id, value]) =>
          JSON.stringify(before[id] ?? null) !== JSON.stringify(value),
      )
      .map(([id]) => id);
  }

  /**
   * Adds a requirement. The client's replacement terms are read in the same transaction as the insert (T-2345):
   * a caller's own transaction (data migration) when it passes one, else a new one.
   */
  async create(
    caller: Caller,
    dto: CreateRequirementDto,
    db?: Prisma.TransactionClient,
    canShareVendors = false,
  ): Promise<RequirementResponse> {
    return db
      ? this.createIn(db, caller, dto, canShareVendors, false)
      : this.prisma.$transaction((tx) =>
          this.createIn(tx, caller, dto, canShareVendors, true),
        );
  }

  private async createIn(
    db: Prisma.TransactionClient,
    caller: Caller,
    dto: CreateRequirementDto,
    canShareVendors: boolean,
    /** A form save: required custom fields must be filled (T-2425a). An import never stops on one. */
    formSave: boolean,
  ): Promise<RequirementResponse> {
    // People and vendors to send it to (T-2454, D-22454): checked before the insert, so a bad one refuses the whole add.
    const userIds = [...new Set(dto.userIds ?? [])];
    const vendorIds = [...new Set(dto.vendorIds ?? [])];
    if (vendorIds.length > 0 && !canShareVendors) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const client = await db.client.findFirst({
      where: {
        AND: [{ id: dto.clientId }, clientScope(caller), { archivedAt: null }],
      },
      select: {
        id: true,
        name: true,
        managerId: true,
        approvalStatus: true,
        replacementDeadlineDays: true,
      },
    });
    if (!client) {
      throw new BadRequestException(
        isOwner(caller.role)
          ? 'Choose an active client.'
          : 'Choose an active client that you manage.',
      );
    }
    // No requirement on a client waiting for approval (T-2052, D-2171, Excel FLOW-004).
    if (client.approvalStatus !== 'APPROVED') {
      throw new ConflictException(CLIENT_NOT_APPROVED_FOR_REQUIREMENT);
    }
    assertCommercialsAllowed(caller, dto);
    assertMayPublish(caller, dto);
    assertJdRanges(dto);
    // A new requirement may not start On hold or Closed without the Owner either (T-1734, D-1734).
    if (
      dto.status !== undefined &&
      needsStatusApproval(dto.status) &&
      !isOwner(caller.role)
    ) {
      throw new ForbiddenException(NEEDS_OWNER_APPROVAL);
    }
    const override: FeeOverride = {
      feePaise: dto.feePaise ?? null,
      feePercentBp: dto.feePercentBp ?? null,
      feeCtcBasis: dto.feeCtcBasis ?? null,
      feeSlabs: cleanSlabs(dto.feeSlabs) ?? null,
      paymentTermsDays: dto.paymentTermsDays ?? null,
    };
    // A JD made with its own fee terms starts with them waiting for approval unless the Owner made it (T-2151, D-2451).
    const commercialStatus = statusAfterEdit(caller.role, override);
    // No replacement days named: the client's replacement terms apply, copied once (T-2345, D-22345). Only a value the
    // caller sends is fee-role gated above; an explicit null still means no period.
    const replacementDays =
      dto.replacementDays !== undefined
        ? dto.replacementDays
        : client.replacementDeadlineDays;
    const customDefs = dto.customFields
      ? await liveFieldDefs(db, caller, 'REQUIREMENT')
      : [];
    const changes = dto.customFields
      ? normalizeCustomChanges(customDefs, dto.customFields)
      : null;
    const customValues = changes ? applyCustomChanges({}, changes) : undefined;
    if (formSave) assertRequiredFilled(customDefs, customValues ?? {});
    const row = await this.insert(db, caller, client.id, dto, {
      replacementDays,
      override,
      commercialStatus,
      customFields: customValues,
    });
    await this.checkTargets(db, caller, userIds, vendorIds);
    await this.writeTargets(db, caller, row.id, userIds, vendorIds);
    const addedIds = changes ? this.changedCustomIds({}, changes) : [];
    if (addedIds.length > 0) {
      await db.requirementChange.create({
        data: {
          requirementId: row.id,
          fromStatus: row.status,
          toStatus: row.status,
          fromOpenings: row.openings,
          toOpenings: row.openings,
          fromPriority: row.priority,
          toPriority: row.priority,
          fromFeePaise: dto.feePaise ?? null,
          toFeePaise: dto.feePaise ?? null,
          customFieldIds: addedIds,
          changedById: caller.id,
        },
      });
    }
    if (hasOverride(override)) {
      await recordOverrideStep(db, {
        requirementId: row.id,
        from: null,
        to: commercialStatus,
        note: null,
        override,
        changedById: caller.id,
      });
      if (commercialStatus === 'PENDING') {
        await askOverrideApproval(db, proposer(caller), row.id);
      }
    }
    // The Owners and the client's Manager are told of the new job (T-2452, D-22452).
    await notifyActivity(db, caller, {
      kind: 'REQUIREMENT_CREATED',
      message: (by) => `${by} added the job ${row.title} for ${client.name}.`,
      userIds: [client.managerId],
      clientId: client.id,
    });
    return (await this.shape(db, caller, [row]))[0];
  }

  /** The requirement row of `create`. */
  private insert(
    db: Prisma.TransactionClient,
    caller: Caller,
    clientId: string,
    dto: CreateRequirementDto,
    commercial: {
      replacementDays: number | null;
      override: FeeOverride;
      commercialStatus: RequirementCommercialStatus;
      customFields: Prisma.InputJsonObject | undefined;
    },
  ) {
    return db.requirement.create({
      data: {
        clientId,
        title: dto.title,
        openings: dto.openings,
        status: dto.status,
        priority: dto.priority,
        filledRule: dto.filledRule,
        autoReopen: dto.autoReopen,
        location: dto.location,
        description: dto.description,
        feePaise: dto.feePaise,
        experienceMinYears: dto.experienceMinYears,
        experienceMaxYears: dto.experienceMaxYears,
        salaryMinPaise: dto.salaryMinPaise,
        salaryMaxPaise: dto.salaryMaxPaise,
        salaryBasis: dto.salaryBasis,
        showClientName: dto.showClientName,
        qualification: dto.qualification,
        ageMin: dto.ageMin,
        ageMax: dto.ageMax,
        gender: dto.gender,
        industry: dto.industry,
        customFields: commercial.customFields,
        feePercentBp: dto.feePercentBp,
        replacementDays: commercial.replacementDays,
        feeCtcBasis: commercial.override.feeCtcBasis,
        feeSlabs: slabsJson(commercial.override.feeSlabs),
        paymentTermsDays: commercial.override.paymentTermsDays,
        commercialStatus: commercial.commercialStatus,
        approvalStatus: 'NOT_SUBMITTED',
        applyToken: dto.publishOnWebsite ? newApplyToken() : undefined,
        createdById: caller.id,
      },
      select: requirementSelect(caller),
    });
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateRequirementDto,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    assertCommercialsAllowed(caller, dto);
    assertMayPublish(caller, dto);
    const {
      publishOnWebsite,
      feeSlabs: sentSlabs,
      customFields: sentCustom,
      ...fields
    } = dto;
    const slabs = cleanSlabs(sentSlabs);
    const customDefs = sentCustom
      ? await liveFieldDefs(this.prisma, caller, 'REQUIREMENT')
      : [];
    const changes = sentCustom
      ? normalizeCustomChanges(customDefs, sentCustom)
      : null;
    await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. Two edits at once would otherwise both log
      // the same `from` (the pattern of `ClientsService.update`).
      const [before] = await tx.$queryRaw<
        {
          status: RequirementStatus;
          openings: number;
          priority: RequirementPriority;
          feePaise: number | null;
          replacementDays: number | null;
          customFields: Prisma.JsonValue;
        }[]
      >`
        SELECT r."status", r."openings", r."priority", r."feePaise", r."replacementDays", r."customFields"
        FROM "requirements" r
        JOIN "clients" c ON c."id" = r."clientId"
        WHERE r."id" = ${id} AND r."archivedAt" IS NULL AND c."agencyId" = ${caller.agencyId}
        FOR UPDATE OF r`;
      if (!before) throw new NotFoundException(NOT_FOUND);
      // An edit that carries `customFields` (the form does, even empty) must leave every required one filled (T-2425a).
      const customValues = changes
        ? applyCustomChanges(before.customFields, changes)
        : undefined;
      assertRequiredFilled(customDefs, customValues ?? {});
      // Hold and close wait for the Owner's approval (T-1734, D-1734): anyone else asks instead.
      if (
        dto.status !== undefined &&
        dto.status !== before.status &&
        needsStatusApproval(dto.status) &&
        !isOwner(caller.role)
      ) {
        throw new ForbiddenException(NEEDS_OWNER_APPROVAL);
      }
      const stored = await tx.requirement.findUniqueOrThrow({
        where: { id },
        select: {
          experienceMinYears: true,
          experienceMaxYears: true,
          salaryMinPaise: true,
          salaryMaxPaise: true,
          ageMin: true,
          ageMax: true,
          applyToken: true,
          commercialStatus: true,
          ...FEE_OVERRIDE_SELECT,
        },
      });
      assertJdRanges({ ...stored, ...fields });
      // The fee override after this edit; a change of it is approved at once only for the Owner (T-2151, D-2451).
      const overrideBefore = overrideOf(stored);
      const overrideAfter: FeeOverride = {
        feePaise:
          fields.feePaise === undefined
            ? overrideBefore.feePaise
            : fields.feePaise,
        feePercentBp:
          fields.feePercentBp === undefined
            ? overrideBefore.feePercentBp
            : fields.feePercentBp,
        feeCtcBasis:
          fields.feeCtcBasis === undefined
            ? overrideBefore.feeCtcBasis
            : fields.feeCtcBasis,
        feeSlabs: slabs === undefined ? overrideBefore.feeSlabs : slabs,
        paymentTermsDays:
          fields.paymentTermsDays === undefined
            ? overrideBefore.paymentTermsDays
            : fields.paymentTermsDays,
      };
      const overrideMoved = !sameOverride(overrideBefore, overrideAfter);
      const commercialStatus = overrideMoved
        ? statusAfterEdit(caller.role, overrideAfter)
        : stored.commercialStatus;
      const updated = await tx.requirement.update({
        where: { id },
        // A person's own status edit is theirs: the rule no longer owns it, so it never reopens it (D-162).
        data: {
          ...fields,
          ...(customValues ? { customFields: customValues } : {}),
          ...(slabs === undefined ? {} : { feeSlabs: slabsJson(slabs) }),
          ...(overrideMoved ? { commercialStatus, commercialNote: null } : {}),
          // Yes keeps the link there is, or makes one; No takes it down (T-1739). Left out changes nothing.
          ...(publishOnWebsite === undefined
            ? {}
            : {
                applyToken: publishOnWebsite
                  ? (stored.applyToken ?? newApplyToken())
                  : null,
              }),
          ...((dto.status !== undefined && dto.status !== before.status) ||
          dto.filledRule === 'OFF'
            ? { autoStatusAt: null }
            : {}),
        },
        select: {
          status: true,
          openings: true,
          priority: true,
          feePaise: true,
          replacementDays: true,
        },
      });
      const changedIds = changes
        ? this.changedCustomIds(before.customFields, changes)
        : [];
      // Only a different status, openings, priority, fee, replacement days or custom value is a change worth a row
      // (D-067, D-2360, D-22422); a custom value is logged by field id only.
      if (
        changedIds.length > 0 ||
        updated.status !== before.status ||
        updated.openings !== before.openings ||
        updated.priority !== before.priority ||
        updated.feePaise !== before.feePaise ||
        updated.replacementDays !== before.replacementDays
      ) {
        await tx.requirementChange.create({
          data: {
            requirementId: id,
            fromStatus: before.status,
            toStatus: updated.status,
            fromOpenings: before.openings,
            toOpenings: updated.openings,
            fromPriority: before.priority,
            toPriority: updated.priority,
            fromFeePaise: before.feePaise,
            toFeePaise: updated.feePaise,
            fromReplacementDays: before.replacementDays,
            toReplacementDays: updated.replacementDays,
            customFieldIds: changedIds,
            changedById: caller.id,
          },
        });
      }
      if (overrideMoved) {
        await recordOverrideStep(tx, {
          requirementId: id,
          from: stored.commercialStatus,
          to: commercialStatus,
          note: null,
          override: overrideAfter,
          changedById: caller.id,
        });
        if (commercialStatus === 'PENDING') {
          await askOverrideApproval(tx, proposer(caller), id);
        }
      }
      // An edit of the openings or of the rule runs the rule again; any other edit leaves a job a person reopened
      // alone. A status set by hand in this same edit wins.
      const ruleEdit =
        dto.openings !== undefined ||
        dto.filledRule !== undefined ||
        dto.autoReopen !== undefined;
      if (ruleEdit && updated.status === before.status) {
        await applyFilledRule(tx, id, caller.id, 'EDIT');
      }
    });
    return this.read(caller, id);
  }

  /**
   * Archives a requirement (never deletes), recording who did it in the same write (T-461,
   * D-068). Its assignments and submissions stay. Archived in between is a 404, so the first
   * archive's time and person are never overwritten.
   */
  async archive(caller: Caller, id: string): Promise<RequirementResponse> {
    await this.editable(caller, id);
    const { count } = await this.prisma.requirement.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: caller.id },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    return this.read(caller, id);
  }

  /**
   * Publishes a requirement to every active vendor, or withdraws it (T-848, D-210). A guarded
   * `updateMany` on the old value plus a log row in one transaction: asking for the value it
   * already has is a 409, never an empty log row. Vendors it is assigned to keep seeing it.
   */
  async setVendorPublication(
    caller: Caller,
    id: string,
    dto: SetVendorPublicationDto,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      // Only a released requirement goes out to every vendor; withdrawing is always allowed (D-234).
      const { count } = await tx.requirement.updateMany({
        where: {
          id,
          archivedAt: null,
          publishedToVendors: !dto.published,
          ...(dto.published ? { approvalStatus: 'APPROVED' as const } : {}),
        },
        data: {
          publishedToVendors: dto.published,
          // The head-start window of the visibility rule starts here (T-883, D-360).
          publishedAt: dto.published ? new Date() : null,
        },
      });
      if (count === 0) {
        const now = await tx.requirement.findFirst({
          where: { id },
          select: { approvalStatus: true },
        });
        if (dto.published && now && now.approvalStatus !== 'APPROVED') {
          throw new ConflictException(NOT_APPROVED);
        }
        throw new ConflictException(
          dto.published ? ALREADY_PUBLISHED : NOT_PUBLISHED,
        );
      }
      await tx.requirementVendorPublicationChange.create({
        data: {
          requirementId: id,
          published: dto.published,
          changedById: caller.id,
        },
      });
      await clearOverridesOnPublication(tx, id, caller.id);
    });
    return this.read(caller, id);
  }

  /**
   * Asks for approval before release (T-837, D-234 to D-236). Allowed while the requirement is not
   * submitted or was rejected. The Owners and the client's Manager, never the caller, get a notice.
   */
  async submitForApproval(
    caller: Caller & { name: string },
    id: string,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const row = await this.stepApproval(
        tx,
        caller,
        id,
        ['NOT_SUBMITTED', 'REJECTED'],
        'PENDING',
        null,
        NOT_SUBMITTABLE,
      );
      // Key-share locked: an Owner deleted meanwhile (a test teardown on the shared database) would
      // otherwise fail the notice's foreign key and turn the whole submit into a 409 (T-966).
      const people = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "users"
        WHERE "agencyId" = ${caller.agencyId} AND "archivedAt" IS NULL
          AND ("role" = 'BOSS' OR "id" = ${row.managerId})
        FOR KEY SHARE`;
      await createNotifications(
        tx,
        people
          .filter((p) => p.id !== caller.id)
          .map((p) => ({
            userId: p.id,
            kind: 'REQUIREMENT_APPROVAL_ASKED' as const,
            message: `${caller.name} asked you to approve ${row.title} (${row.clientName}).`,
          })),
      );
    });
    return this.read(caller, id);
  }

  /** Approves a requirement waiting for it; the person who submitted it cannot, unless they are the Owner (D-235). */
  async approve(
    caller: Caller & { name: string },
    id: string,
  ): Promise<RequirementResponse> {
    return this.decide(caller, id, 'APPROVED', null);
  }

  /** Rejects it with a reason the submitter reads; they may fix and submit again (D-235). */
  async reject(
    caller: Caller & { name: string },
    id: string,
    dto: RejectRequirementDto,
  ): Promise<RequirementResponse> {
    return this.decide(caller, id, 'REJECTED', dto.reason);
  }

  private async decide(
    caller: Caller & { name: string },
    id: string,
    to: 'APPROVED' | 'REJECTED',
    reason: string | null,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      // Locked first, so the submitter read below is the one that put it in the state `stepApproval` then moves.
      await this.lock(tx, id);
      const submitter = await tx.requirementApprovalChange.findFirst({
        where: { requirementId: id, toStatus: 'PENDING' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { changedById: true },
      });
      if (!isOwner(caller.role) && submitter?.changedById === caller.id) {
        throw new ForbiddenException(OWN_REQUEST);
      }
      const row = await this.stepApproval(
        tx,
        caller,
        id,
        ['PENDING'],
        to,
        reason,
        NOT_PENDING,
      );
      if (submitter && submitter.changedById !== caller.id) {
        const submitterUser = await tx.user.findFirst({
          where: {
            AND: [
              { id: submitter.changedById, archivedAt: null },
              inAgency(caller),
            ],
          },
          select: { id: true },
        });
        if (submitterUser) {
          await createNotifications(tx, [
            {
              userId: submitterUser.id,
              kind: 'REQUIREMENT_APPROVAL_DECIDED',
              message:
                to === 'APPROVED'
                  ? `${caller.name} approved ${row.title} (${row.clientName}).`
                  : `${caller.name} rejected ${row.title} (${row.clientName}): ${reason}`,
            },
          ]);
        }
      }
    });
    return this.read(caller, id);
  }

  /**
   * Approves or rejects a JD's fee override waiting for it (T-2151, D-2451): the Owner, or the client's Manager
   * (`requirementScope`) who did not propose it. A guarded `updateMany` on PENDING under the row lock, the trail row
   * (with the override decided) and a notice to the proposer, in one transaction.
   */
  async decideCommercial(
    caller: Caller & { name: string },
    id: string,
    to: 'APPROVED' | 'REJECTED',
    reason: string | null,
  ): Promise<RequirementResponse> {
    if (!canDecideRequirementCommercial(caller.role)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const row = await tx.requirement.findUniqueOrThrow({
        where: { id },
        select: {
          title: true,
          commercialStatus: true,
          ...FEE_OVERRIDE_SELECT,
          client: { select: { name: true } },
        },
      });
      if (row.commercialStatus !== 'PENDING') {
        throw new ConflictException(OVERRIDE_NOT_PENDING);
      }
      const asked = await tx.requirementCommercialChange.findFirst({
        where: { requirementId: id, toStatus: 'PENDING' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { changedById: true },
      });
      if (!isOwner(caller.role) && asked?.changedById === caller.id) {
        throw new ForbiddenException(OWN_OVERRIDE);
      }
      const { count } = await tx.requirement.updateMany({
        where: { id, archivedAt: null, commercialStatus: 'PENDING' },
        data: {
          commercialStatus: to,
          commercialNote: to === 'REJECTED' ? reason : null,
        },
      });
      if (count === 0) throw new ConflictException(OVERRIDE_NOT_PENDING);
      await recordOverrideStep(tx, {
        requirementId: id,
        from: 'PENDING',
        to,
        note: reason,
        override: overrideOf(row),
        changedById: caller.id,
      });
      if (asked && asked.changedById !== caller.id) {
        const person = await tx.user.findFirst({
          where: {
            AND: [
              { id: asked.changedById, archivedAt: null },
              inAgency(caller),
            ],
          },
          select: { id: true },
        });
        if (person) {
          await createNotifications(tx, [
            {
              userId: person.id,
              kind: 'REQUIREMENT_APPROVAL_DECIDED',
              message:
                to === 'APPROVED'
                  ? `${caller.name} approved the fee terms of ${row.title} (${row.client.name}).`
                  : `${caller.name} rejected the fee terms of ${row.title} (${row.client.name}): ${reason}`,
            },
          ]);
        }
      }
    });
    return this.read(caller, id);
  }

  /**
   * The fee override's trail of one requirement in scope, newest first (D-2456). It carries the fee, so only the fee
   * roles read it (403 for the rest, checked here because `@RequirePermission` ignores `@Roles`).
   */
  async commercialChanges(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<RequirementCommercialChangePage> {
    if (!canSeeRequirementFee(caller.role)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const requirement = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller)] },
      select: { id: true },
    });
    if (!requirement) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.RequirementCommercialChangeWhereInput = {
      requirementId: id,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementCommercialChange.findMany({
        where,
        select: {
          id: true,
          fromStatus: true,
          toStatus: true,
          note: true,
          ...FEE_OVERRIDE_SELECT,
          changedBy: STAFF_SELECT,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementCommercialChange.count({ where }),
    ]);
    return {
      items: rows.map(({ createdAt, feeSlabs, ...row }) => ({
        ...row,
        feeSlabs: slabsOf(feeSlabs),
        createdAt: createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Row lock: Prisma can't express FOR UPDATE. Two approval steps at once then run one after the other. */
  private async lock(tx: Prisma.TransactionClient, id: string) {
    const [row] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "requirements"
      WHERE "id" = ${id} AND "archivedAt" IS NULL
      FOR UPDATE`;
    if (!row) throw new NotFoundException(NOT_FOUND);
  }

  /**
   * One approval step: a guarded `updateMany` on the statuses allowed to move, plus the log row,
   * in the caller's transaction (409 when the status moved meanwhile). Returns the names the notices use.
   */
  private async stepApproval(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
    from: RequirementApprovalStatus[],
    to: RequirementApprovalStatus,
    note: string | null,
    refusal: string,
  ) {
    await this.lock(tx, id);
    const before = await tx.requirement.findFirst({
      where: { id, archivedAt: null },
      select: {
        approvalStatus: true,
        title: true,
        client: { select: { name: true, managerId: true } },
      },
    });
    if (!before) throw new NotFoundException(NOT_FOUND);
    if (!from.includes(before.approvalStatus)) {
      throw new ConflictException(refusal);
    }
    const { count } = await tx.requirement.updateMany({
      where: { id, archivedAt: null, approvalStatus: before.approvalStatus },
      data: {
        approvalStatus: to,
        approvalNote: to === 'REJECTED' ? note : null,
      },
    });
    if (count === 0) {
      throw new ConflictException(refusal);
    }
    await tx.requirementApprovalChange.create({
      data: {
        requirementId: id,
        fromStatus: before.approvalStatus,
        toStatus: to,
        note,
        changedById: caller.id,
      },
    });
    return {
      title: before.title,
      clientName: before.client.name,
      managerId: before.client.managerId,
    };
  }

  /** Puts a team lead or recruiter on a requirement. `assignedById` is the caller. */
  async assign(
    caller: Caller,
    id: string,
    dto: AssignRequirementDto,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    const user = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: dto.userId },
          { archivedAt: null },
          assignableScope(caller),
        ],
      },
      select: { id: true },
    });
    if (!user) throw new BadRequestException(notAssignable(caller));
    const existing = await this.prisma.requirementAssignment.findFirst({
      where: { requirementId: id, userId: user.id },
      select: { id: true },
    });
    if (existing) throw new ConflictException(ALREADY_ASSIGNED);
    await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. Two assigns at once would otherwise both count
      // the same number of people and pass `MAX_ASSIGNEES` together.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "requirements"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!locked) throw new NotFoundException(NOT_FOUND);
      const assignees = await tx.requirementAssignment.count({
        where: { requirementId: id },
      });
      if (assignees >= MAX_ASSIGNEES) {
        throw new BadRequestException(
          `A requirement can have at most ${MAX_ASSIGNEES} people assigned.`,
        );
      }
      try {
        await tx.requirementAssignment.create({
          data: { requirementId: id, userId: user.id, assignedById: caller.id },
        });
        await tx.requirementAssignmentChange.create({
          data: {
            requirementId: id,
            userId: user.id,
            action: 'ASSIGNED',
            changedById: caller.id,
          },
        });
        await this.notifyAssigned(tx, caller, id, [user.id]);
      } catch (error) {
        // The same person assigned twice at once: the unique (requirement, user) index stops it.
        if (isUniqueViolation(error)) {
          throw new ConflictException(ALREADY_ASSIGNED);
        }
        throw error;
      }
    });
    return this.read(caller, id);
  }

  /**
   * Sends a requirement to many team leads, recruiters and vendors in one request (T-2445, CH-26, D-22445). Every target
   * is checked before anything is written, and the writes are one transaction: one bad id refuses the whole request (400
   * with a `code` and the ids). Targets already on the requirement are skipped (no second row, no trail row). People get
   * the same `assignableScope` and `MAX_ASSIGNEES` rules and `ASSIGNED` trail row as `assign`; vendors the same
   * `vendorScope`, active and approved rules as `VendorRequirementsService.assign`, and only with `canShareVendors` (the
   * caller's vendors assign permission, read by the controller), else 403. Each person added is told (T-2454, D-22454).
   */
  async assignMany(
    caller: Caller,
    id: string,
    dto: BulkAssignRequirementDto,
    canShareVendors: boolean,
  ): Promise<BulkAssignRequirementResponse> {
    const userIds = [...new Set(dto.userIds ?? [])];
    const vendorIds = [...new Set(dto.vendorIds ?? [])];
    if (userIds.length === 0 && vendorIds.length === 0) {
      throw bulkRefusal(NOTHING_CHOSEN, 'NOTHING_CHOSEN', 'userIds', []);
    }
    if (vendorIds.length > 0 && !canShareVendors) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    await this.editable(caller, id);
    await this.checkTargets(this.prisma, caller, userIds, vendorIds);
    const result = await this.prisma.$transaction(async (tx) => {
      // The same row lock as `assign`, so a single assign at the same time cannot pass `MAX_ASSIGNEES` with this one.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "requirements"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!locked) throw new NotFoundException(NOT_FOUND);
      return this.writeTargets(tx, caller, id, userIds, vendorIds);
    });
    return { requirement: await this.read(caller, id), ...result };
  }

  /**
   * Checks every person and vendor named before anything is written (`assignMany` and a new requirement): people in
   * `assignableScope` and active, vendors in `vendorScope`, active and approved. A bad one refuses the whole request.
   */
  private async checkTargets(
    db: Pick<Prisma.TransactionClient, 'user' | 'vendor'>,
    caller: Caller,
    userIds: string[],
    vendorIds: string[],
  ): Promise<void> {
    if (userIds.length > 0) {
      const users = await db.user.findMany({
        where: {
          AND: [
            { id: { in: userIds } },
            { archivedAt: null },
            assignableScope(caller),
          ],
        },
        select: { id: true },
      });
      const found = new Set(users.map((u) => u.id));
      const bad = userIds.filter((userId) => !found.has(userId));
      if (bad.length > 0) {
        throw bulkRefusal(
          notAssignable(caller),
          'NOT_ASSIGNABLE',
          'userIds',
          bad,
        );
      }
    }
    if (vendorIds.length > 0) {
      const vendors = await db.vendor.findMany({
        where: {
          AND: [
            { id: { in: vendorIds } },
            vendorScope(caller),
            { archivedAt: null },
          ],
        },
        select: { id: true },
      });
      const found = new Set(vendors.map((v) => v.id));
      const bad = vendorIds.filter((vendorId) => !found.has(vendorId));
      if (bad.length > 0) {
        throw bulkRefusal(
          VENDOR_UNAVAILABLE,
          'VENDOR_UNAVAILABLE',
          'vendorIds',
          bad,
        );
      }
      const unapproved: string[] = [];
      for (const vendorId of vendorIds) {
        try {
          await assertVendorApproved(db, vendorId);
        } catch (error) {
          if (!(error instanceof ConflictException)) throw error;
          unapproved.push(vendorId);
        }
      }
      if (unapproved.length > 0) {
        throw bulkRefusal(
          VENDOR_NOT_APPROVED_MESSAGE,
          'VENDOR_NOT_APPROVED',
          'vendorIds',
          unapproved,
        );
      }
    }
  }

  /**
   * Writes checked targets onto a requirement in the caller's transaction: skips those already on it, enforces
   * `MAX_ASSIGNEES`, writes the rows and `ASSIGNED` trail rows, and tells each person added (never the caller).
   */
  private async writeTargets(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
    userIds: string[],
    vendorIds: string[],
  ): Promise<{
    addedUserIds: string[];
    skippedUserIds: string[];
    addedVendorIds: string[];
    skippedVendorIds: string[];
  }> {
    const onUsers =
      userIds.length > 0
        ? await tx.requirementAssignment.findMany({
            where: { requirementId: id, userId: { in: userIds } },
            select: { userId: true },
          })
        : [];
    const onVendors =
      vendorIds.length > 0
        ? await tx.vendorRequirement.findMany({
            where: { requirementId: id, vendorId: { in: vendorIds } },
            select: { vendorId: true },
          })
        : [];
    const hasUser = new Set(onUsers.map((a) => a.userId));
    const hasVendor = new Set(onVendors.map((a) => a.vendorId));
    const addedUserIds = userIds.filter((u) => !hasUser.has(u));
    const addedVendorIds = vendorIds.filter((v) => !hasVendor.has(v));
    if (addedUserIds.length > 0) {
      const assignees = await tx.requirementAssignment.count({
        where: { requirementId: id },
      });
      if (assignees + addedUserIds.length > MAX_ASSIGNEES) {
        throw new BadRequestException(
          `A requirement can have at most ${MAX_ASSIGNEES} people assigned.`,
        );
      }
    }
    try {
      if (addedUserIds.length > 0) {
        await tx.requirementAssignment.createMany({
          data: addedUserIds.map((userId) => ({
            requirementId: id,
            userId,
            assignedById: caller.id,
          })),
        });
        await tx.requirementAssignmentChange.createMany({
          data: addedUserIds.map((userId) => ({
            requirementId: id,
            userId,
            action: 'ASSIGNED' as const,
            changedById: caller.id,
          })),
        });
      }
      if (addedVendorIds.length > 0) {
        await tx.vendorRequirement.createMany({
          data: addedVendorIds.map((vendorId) => ({
            requirementId: id,
            vendorId,
            assignedById: caller.id,
          })),
        });
      }
    } catch (error) {
      // A vendor share from the vendor page is not under the requirement lock: it can land in between.
      if (isUniqueViolation(error)) throw new ConflictException(BULK_RACE);
      throw error;
    }
    await this.notifyAssigned(tx, caller, id, addedUserIds);
    return {
      addedUserIds,
      skippedUserIds: userIds.filter((u) => hasUser.has(u)),
      addedVendorIds,
      skippedVendorIds: vendorIds.filter((v) => hasVendor.has(v)),
    };
  }

  /**
   * Tells each person put on a requirement (T-2454, D-22454): one `REQUIREMENT_ASSIGNED` row each, never the caller,
   * an archived person or another agency (`audienceIds`). Runs in the transaction of the assignment.
   */
  private async notifyAssigned(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
    userIds: string[],
  ): Promise<void> {
    if (userIds.length === 0) return;
    const ids = await audienceIds(tx, caller, { id: { in: userIds } });
    if (ids.length === 0) return;
    const [job, by] = await Promise.all([
      tx.requirement.findUniqueOrThrow({
        where: { id },
        select: {
          title: true,
          clientId: true,
          client: { select: { name: true } },
        },
      }),
      tx.user.findUniqueOrThrow({
        where: { id: caller.id },
        select: { name: true },
      }),
    ]);
    await createNotifications(
      tx,
      ids.map((userId) => ({
        userId,
        kind: 'REQUIREMENT_ASSIGNED' as const,
        clientId: job.clientId,
        message: `${by.name} put you on the job ${job.title} (${job.client.name}).`,
      })),
    );
  }

  /**
   * Takes many team leads, recruiters and vendors off a requirement in one request (T-2454, D-22454). People must be in
   * `assignableScope` and vendors in `vendorScope` (needs `canShareVendors`, else 403); one out of reach refuses the
   * whole request (400, `code` and `ids`). Anyone not on it is skipped. Each removal writes the `REMOVED` trail row and
   * clears the payout term, as the single removals do.
   */
  async unassignMany(
    caller: Caller,
    id: string,
    dto: BulkUnassignRequirementDto,
    canShareVendors: boolean,
  ): Promise<BulkUnassignRequirementResponse> {
    const userIds = [...new Set(dto.userIds ?? [])];
    const vendorIds = [...new Set(dto.vendorIds ?? [])];
    if (userIds.length === 0 && vendorIds.length === 0) {
      throw bulkRefusal(NOTHING_CHOSEN, 'NOTHING_CHOSEN', 'userIds', []);
    }
    if (vendorIds.length > 0 && !canShareVendors) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    await this.editable(caller, id);
    if (vendorIds.length > 0) {
      const vendors = await this.prisma.vendor.findMany({
        where: { AND: [{ id: { in: vendorIds } }, vendorScope(caller)] },
        select: { id: true },
      });
      const found = new Set(vendors.map((v) => v.id));
      const bad = vendorIds.filter((vendorId) => !found.has(vendorId));
      if (bad.length > 0) {
        throw bulkRefusal(
          VENDOR_UNAVAILABLE,
          'VENDOR_UNAVAILABLE',
          'vendorIds',
          bad,
        );
      }
    }
    if (userIds.length > 0) {
      const users = await this.prisma.user.findMany({
        where: { AND: [{ id: { in: userIds } }, assignableScope(caller)] },
        select: { id: true },
      });
      const found = new Set(users.map((u) => u.id));
      const bad = userIds.filter((userId) => !found.has(userId));
      if (bad.length > 0) {
        throw bulkRefusal(
          notAssignable(caller),
          'NOT_ASSIGNABLE',
          'userIds',
          bad,
        );
      }
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "requirements"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!locked) throw new NotFoundException(NOT_FOUND);
      const onUsers =
        userIds.length > 0
          ? await tx.requirementAssignment.findMany({
              where: { requirementId: id, userId: { in: userIds } },
              select: { userId: true },
            })
          : [];
      const onVendors =
        vendorIds.length > 0
          ? await tx.vendorRequirement.findMany({
              where: { requirementId: id, vendorId: { in: vendorIds } },
              select: { vendorId: true },
            })
          : [];
      const hadUser = new Set(onUsers.map((a) => a.userId));
      const hadVendor = new Set(onVendors.map((a) => a.vendorId));
      const removedUserIds = userIds.filter((u) => hadUser.has(u));
      const removedVendorIds = vendorIds.filter((v) => hadVendor.has(v));
      if (removedUserIds.length > 0) {
        await tx.requirementAssignment.deleteMany({
          where: { requirementId: id, userId: { in: removedUserIds } },
        });
        await tx.requirementAssignmentChange.createMany({
          data: removedUserIds.map((userId) => ({
            requirementId: id,
            userId,
            action: 'REMOVED' as const,
            changedById: caller.id,
          })),
        });
      }
      if (removedVendorIds.length > 0) {
        await tx.vendorRequirement.deleteMany({
          where: { requirementId: id, vendorId: { in: removedVendorIds } },
        });
      }
      for (const userId of removedUserIds) {
        await clearPayoutTermIn(tx, id, { userId }, caller.id);
      }
      for (const vendorId of removedVendorIds) {
        await clearPayoutTermIn(tx, id, { vendorId }, caller.id);
      }
      return {
        removedUserIds,
        skippedUserIds: userIds.filter((u) => !hadUser.has(u)),
        removedVendorIds,
        skippedVendorIds: vendorIds.filter((v) => !hadVendor.has(v)),
      };
    });
    return { requirement: await this.read(caller, id), ...result };
  }

  /**
   * Takes someone off a requirement: deletes the assignment row (D-015) and writes the
   * `REMOVED` trail row in the same transaction (D-062), so who removed whom is not lost.
   */
  async unassign(
    caller: Caller,
    id: string,
    userId: string,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    const assignment = await this.prisma.requirementAssignment.findFirst({
      where: { requirementId: id, userId, user: assignableScope(caller) },
      select: { id: true },
    });
    if (!assignment) {
      throw new NotFoundException('This assignment was not found.');
    }
    await this.prisma.$transaction(async (tx) => {
      // A second removal at once finds no row: `deleteMany` says so, and only one trail row is written.
      const { count } = await tx.requirementAssignment.deleteMany({
        where: { id: assignment.id },
      });
      if (count === 0) {
        throw new NotFoundException('This assignment was not found.');
      }
      await tx.requirementAssignmentChange.create({
        data: {
          requirementId: id,
          userId,
          action: 'REMOVED',
          changedById: caller.id,
        },
      });
      await clearPayoutTermIn(tx, id, { userId }, caller.id);
    });
    return this.read(caller, id);
  }

  /**
   * Who was put on and taken off one requirement in scope, newest first, paginated (D-062).
   * A removed person's assignment row is gone; this is where the removal is kept.
   */
  async assignmentChanges(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<AssignmentChangePage> {
    const requirement = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller)] },
      select: { id: true },
    });
    if (!requirement) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.RequirementAssignmentChangeWhereInput = {
      requirementId: id,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementAssignmentChange.findMany({
        where,
        select: {
          id: true,
          action: true,
          user: STAFF_SELECT,
          changedBy: STAFF_SELECT,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementAssignmentChange.count({ where }),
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

  /**
   * The status, openings, priority and fee edits of one requirement in scope, newest first,
   * paginated (D-067). The rows carry the fee, so a role that does not see it (Team Lead) is refused, T-1730.
   */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<RequirementChangePage> {
    if (!canSeeRequirementHistory(caller.role)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const requirement = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller)] },
      select: { id: true },
    });
    if (!requirement) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.RequirementChangeWhereInput = { requirementId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementChange.findMany({
        where,
        select: {
          id: true,
          fromStatus: true,
          toStatus: true,
          fromOpenings: true,
          toOpenings: true,
          fromPriority: true,
          toPriority: true,
          fromFeePaise: true,
          toFeePaise: true,
          fromReplacementDays: true,
          toReplacementDays: true,
          fromJdFileName: true,
          toJdFileName: true,
          customFieldIds: true,
          changedBy: STAFF_SELECT,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementChange.count({ where }),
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

  /**
   * An active requirement the caller can see, or 404 (out of scope looks like missing). Which
   * writes a role may make is the route's `@Roles`; which rows, this scope.
   */
  private async editable(caller: Caller, id: string) {
    const row = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller), { archivedAt: null }] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
  }

  /**
   * The requirement after a change the caller just made. Read by id: a TL who takes their
   * team off a requirement still gets the result of that change. Columns follow the caller.
   */
  private async read(caller: Caller, id: string): Promise<RequirementResponse> {
    const row = await this.prisma.requirement.findFirstOrThrow({
      where: { id },
      select: requirementSelect(caller),
    });
    return (await this.shape(this.prisma, caller, [row]))[0];
  }
}
