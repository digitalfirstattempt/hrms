import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CLIENT_FEE_HISTORY_ROLES,
  CLIENT_NOT_APPROVED_MESSAGE,
  canSeeClientFee,
  clientFieldRefusal,
  clientFieldsForServiceType,
  commercialModelRefusal,
  commercialTermsError,
  isOwner,
  MANAGEMENT_ROLES,
  type ClientCommercialModel,
  type ClientFeeCtcBasis,
  type ClientFeeModel,
  type CommercialTerms,
  type ClientSourcingFeeBasis,
  type ClientServiceType,
  type ClientStatus,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope, clientWriteScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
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
import { PrismaService } from '../prisma/prisma.service.js';
import {
  normaliseTerms,
  recordSnapshot,
  rulesJson,
  termsOf,
} from './client-commercial.js';
import {
  commercialEditRows,
  writeCommercialEdits,
} from './client-commercial-edits.js';
import { feeEditOf } from './client-fee-edits.js';
import { lockClient } from './lock-client.js';
import { ClientCoversService } from './client-covers.service.js';
import { decidablePendingRevision } from './fee-revisions.js';
import { FeeRevisionsService } from './fee-revisions.service.js';
import { assertContractOrder } from './contract-expiry.js';
import { paymentTermsFor } from '../invoices/expected-invoice.js';
import { billingTermsFor, type BillingTerms } from './billing-terms.js';
import { CONTRACT_END_AGREEMENTS, contractEnd } from './contract-worklist.js';
import type { ClientApprovalChangePage } from './dto/client-approval-change.response.js';
import type { ClientCommercialEditPage } from './dto/client-commercial-edit.response.js';
import type { ClientFeeEditPage } from './dto/client-fee-edit.response.js';
import type { ClientChangePage } from './dto/client-change.response.js';
import type { ClientPage, ClientResponse } from './dto/client.response.js';
import type {
  ClientLocationDto,
  CreateClientDto,
} from './dto/create-client.dto.js';
import type { ClientSort, ListClientsQuery } from './dto/list-clients.query.js';
import type { DecideClientApprovalDto } from './dto/decide-client-approval.dto.js';
import type { UpdateClientDto } from './dto/update-client.dto.js';
import { assertMayOwnOnboarding } from './onboarding-owner.js';
import { notifyActivity } from '../common/activity-notice.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
/** An edit may ask for a fee revision, whose notice names the asker. */
type EditCaller = Caller & Pick<SessionUser, 'name'>;

/** The fields of `ClientResponse` (`primaryContact` is the one active primary contact). */
const CLIENT_SELECT = {
  id: true,
  code: true,
  name: true,
  status: true,
  industry: true,
  gstin: true,
  address: true,
  city: true,
  state: true,
  locations: {
    select: { city: true, state: true, address: true },
    orderBy: [{ city: 'asc' }, { state: 'asc' }],
  },
  billingDays: true,
  creditDays: true,
  replacementDeadlineDays: true,
  replacementConditions: true,
  billingCycle: true,
  dropPayoutRule: true,
  feeModel: true,
  serviceType: true,
  feePaise: true,
  feeCtcBasis: true,
  sourcingFeePaise: true,
  sourcingFeeBasisPoints: true,
  requiredSubmissionFields: true,
  sourcingFeeCtcBasis: true,
  targetJoinings: true,
  closingDate: true,
  contractStartsOn: true,
  contractEndsOn: true,
  approvalStatus: true,
  approvalDecidedBy: { select: { id: true, name: true } },
  approvalDecidedAt: true,
  approvalReason: true,
  manager: { select: { id: true, name: true } },
  onboardingOwner: { select: { id: true, name: true } },
  contacts: {
    where: { isPrimary: true, archivedAt: null },
    select: { id: true, name: true, email: true, phone: true },
    orderBy: { createdAt: 'asc' },
    take: 1,
  },
  agreements: CONTRACT_END_AGREEMENTS,
  archivedAt: true,
  archivedBy: { select: { id: true, name: true } },
  customFields: true,
  createdAt: true,
} satisfies Prisma.ClientSelect;

type ClientRow = Prisma.ClientGetPayload<{ select: typeof CLIENT_SELECT }>;

const ORDER_BY: Record<ClientSort, Prisma.ClientOrderByWithRelationInput> = {
  name: { name: 'asc' },
  '-name': { name: 'desc' },
  code: { code: 'asc' },
  '-code': { code: 'desc' },
  createdAt: { createdAt: 'asc' },
  '-createdAt': { createdAt: 'desc' },
};

/** The client columns `CLIENT_COMMERCIAL_FIELDS` names that sit on the client row itself (T-1914). */
const COMMERCIAL_FIELDS_SELECT = {
  feeModel: true,
  serviceType: true,
  feePaise: true,
  sourcingFeePaise: true,
  sourcingFeeBasisPoints: true,
  sourcingFeeCtcBasis: true,
  feeCtcBasis: true,
  billingDays: true,
  creditDays: true,
  replacementDeadlineDays: true,
  replacementConditions: true,
  billingCycle: true,
  dropPayoutRule: true,
  targetJoinings: true,
} satisfies Prisma.ClientSelect;

/** The columns `termsOf` reads. */
const FEE_TERMS_SELECT = {
  commercialModel: true,
  feePaise: true,
  feeBasisPoints: true,
  minFeePaise: true,
  feeBase: true,
  feeRules: true,
} satisfies Prisma.ClientSelect;

const NOT_FOUND = 'This client was not found.';
/** Starting terms on create are the Owner's, like `PUT .../commercial-terms` (T-2344, D-22344). */
const STARTING_TERMS_OWNER_ONLY =
  'Only the Owner can set commercial terms. Create the client without them.';
/** The trail row of a client the data import brought over approved (T-2052, D-2171). */
const IMPORTED_APPROVAL_REASON =
  'Imported from the old system, already working.';
const CHANGED =
  'This client was changed by someone else. Reload and try again.';

/** A person on a change row, the shape of `ClientManager`. */
const PERSON = { select: { id: true, name: true } } as const;

/** `CLI-0001`, `cli 12`, `0001` or `12` → the code number; anything else → `null`. */
export function parseClientCode(q: string): number | null {
  const match = /^(?:CLI[-\s]?)?(\d{1,9})$/i.exec(q);
  return match ? Number(match[1]) : null;
}

/**
 * The manager to store, as decided by the caller's role (D-016, amended in T-207): the Owner
 * names any active Manager or themselves, and runs the client themselves when they name no one
 * on create; a Manager runs their own clients and may not name someone else. `requested` is the
 * body's `managerId` (`undefined` when absent); `current` is the stored one on update.
 */
export function managerIdFor(
  caller: Caller,
  requested: string | undefined,
  current?: string,
): string {
  if (isOwner(caller.role)) return requested ?? current ?? caller.id;
  if (requested !== undefined && requested !== caller.id) {
    throw new ForbiddenException(
      'Only the Owner can give a client to another manager.',
    );
  }
  return caller.id;
}

/** A client's sourcing fee is flat or a percent, never both (T-2053, D-2132; also a CHECK). */
function assertOneSourcingFee(
  paise: number | null | undefined,
  basisPoints: number | null | undefined,
) {
  if (paise != null && basisPoints != null) {
    throw new BadRequestException(
      'Set the sourcing fee as an amount or a percentage, not both.',
    );
  }
}

/** A sourcing basis needs a percent sourcing fee to apply to (T-2312; also a CHECK). */
function assertSourcingBasisHasPercent(
  basis: ClientSourcingFeeBasis | null | undefined,
  basisPoints: number | null | undefined,
) {
  if (basis != null && basisPoints == null) {
    throw new BadRequestException(
      'Set a percentage sourcing fee before choosing what it is a share of.',
    );
  }
}

/**
 * The model on the row of a Payroll Staffing client created without starting terms (T-2344c, D-22344c): the column
 * cannot be null, so it holds a payroll-family model with no amounts, never the FLAT recruitment default.
 */
const PAYROLL_PLACEHOLDER_MODEL = 'PER_HEAD' satisfies ClientCommercialModel;

/** Why a new Payroll Staffing client refuses a fee without starting terms (T-2344c): the fee belongs to its terms. */
const PAYROLL_FEE_NEEDS_TERMS =
  'A Payroll Staffing fee is set in its commercial terms. Leave the fee empty, or set the commercial terms.';

/** The recruitment-only fields of a client, as a body or a stored row holds them (T-2344). */
interface RecruitmentOnlyValues {
  feeModel?: ClientFeeModel;
  targetJoinings?: number | null;
  replacementDeadlineDays?: number | null;
  replacementConditions?: string | null;
}

/**
 * A Payroll Staffing client refuses the recruitment-only fields (T-2344, D-22344, `clientFieldsForServiceType`): a value
 * other than null is a 400. `feeModel` is a required column with a default, so it is refused only when it differs from
 * `keptFeeModel` (the default on create, the stored one on an edit): a form that sends the default back is not refused.
 */
function assertFieldsFitServiceType(
  serviceType: ClientServiceType,
  values: RecruitmentOnlyValues,
  keptFeeModel: ClientFeeModel,
) {
  for (const field of clientFieldsForServiceType(serviceType).refused) {
    const value = values[field];
    const refused =
      field === 'feeModel'
        ? value !== undefined && value !== keptFeeModel
        : value !== undefined && value !== null;
    if (refused) throw new BadRequestException(clientFieldRefusal(field));
  }
}

/**
 * The starting terms of a new client, checked (T-2344, D-22344): Owner only, like `PUT .../commercial-terms` (a Manager
 * may approve their own client, so the pending state is no Owner check), valid, of the service type's family, one fee.
 */
function startingTerms(
  caller: Caller,
  dto: CreateClientDto,
  serviceType: ClientServiceType,
): CommercialTerms | null {
  if (!dto.commercial) return null;
  if (!isOwner(caller.role)) {
    throw new ForbiddenException(STARTING_TERMS_OWNER_ONLY);
  }
  const terms = normaliseTerms(dto.commercial);
  const problem =
    commercialTermsError(terms) ??
    commercialModelRefusal(terms.model, serviceType);
  if (problem) throw new BadRequestException(problem);
  if (dto.feePaise != null && dto.feePaise !== terms.feePaise) {
    throw new BadRequestException(
      'Set the fee in the commercial terms only, not twice.',
    );
  }
  return terms;
}

/** A location as stored: an absent state or address is null. */
function locationRow(l: ClientLocationDto) {
  return { city: l.city, state: l.state ?? null, address: l.address ?? null };
}

function toResponse(
  row: ClientRow,
  today: string,
  alertDays: number,
  /** The terms billing uses, or null for a role that may not see fees. */
  billingTerms: BillingTerms | null,
  showFee: boolean,
  /** The agency's `invoices.defaultDueDays`. */
  defaultDueDays: number,
): ClientResponse {
  const ending = contractEnd(row, today, alertDays);
  const {
    contacts,
    agreements: _agreements,
    closingDate,
    contractStartsOn,
    contractEndsOn,
    approvalDecidedAt,
    archivedAt,
    createdAt,
    customFields,
    ...fields
  } = row;
  return {
    ...fields,
    customFields: readCustomValues(customFields),
    // The fee model is a recruitment field: a Payroll Staffing client has none to show (T-2344c, D-22344c).
    feeModel: clientFieldsForServiceType(fields.serviceType).refused.includes(
      'feeModel',
    )
      ? null
      : fields.feeModel,
    // Client revenue is for management and finance only (T-1762, Excel FLOW-016).
    ...(showFee
      ? {}
      : {
          feePaise: null,
          sourcingFeePaise: null,
          sourcingFeeBasisPoints: null,
          sourcingFeeCtcBasis: null,
          feeCtcBasis: null,
        }),
    billingTerms: showFee ? billingTerms : null,
    paymentTerms: paymentTermsFor(null, fields.creditDays, defaultDueDays),
    closingDate: fromDbDate(closingDate),
    contractStartsOn: fromDbDate(contractStartsOn),
    contractEndsOn: fromDbDate(contractEndsOn),
    contractEndsInDays: ending?.daysLeft ?? null,
    contractEndsFrom: ending?.from ?? null,
    approvalDecidedAt: approvalDecidedAt?.toISOString() ?? null,
    primaryContact: contacts[0] ?? null,
    archivedAt: archivedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
  };
}

@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly revisions: FeeRevisionsService,
    private readonly covers: ClientCoversService,
  ) {}

  /** One client as the API sends it: the contract alert follows the Owner's setting. */
  private async respond(
    caller: Pick<Caller, 'agencyId' | 'role'>,
    row: ClientRow,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ClientResponse> {
    const [shown] = await this.toResponses(caller, [row], db);
    return shown;
  }

  /** Clients as the API sends them, with the fee terms billing uses (T-2507) for the fee roles. */
  private async toResponses(
    caller: Pick<Caller, 'agencyId' | 'role'>,
    rows: ClientRow[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ClientResponse[]> {
    const today = indiaDay(new Date());
    const alertDays = await this.settings.get(
      'clients.contractAlertDays',
      caller.agencyId,
    );
    const defaultDueDays = await this.settings.get(
      'invoices.defaultDueDays',
      caller.agencyId,
    );
    const showFee = canSeeClientFee(caller.role);
    const terms = showFee
      ? await billingTermsFor(
          db,
          rows.map((row) => row.id),
          today,
        )
      : new Map<string, BillingTerms>();
    return this.hide(
      caller,
      rows.map((row) =>
        toResponse(
          row,
          today,
          alertDays,
          terms.get(row.id) ?? null,
          showFee,
          defaultDueDays,
        ),
      ),
    );
  }

  /** Drops the values of custom fields hidden from the caller's role (T-2421, D-22407); the Owner keeps every value. */
  private async hide(
    caller: Pick<Caller, 'agencyId' | 'role'>,
    items: ClientResponse[],
  ): Promise<ClientResponse[]> {
    if (isOwner(caller.role)) return items;
    const hidden = await hiddenFieldIds(
      this.prisma,
      caller.agencyId,
      caller.role,
      'CLIENT',
    );
    if (hidden.size === 0) return items;
    return items.map((item) => ({
      ...item,
      customFields: Object.fromEntries(
        Object.entries(item.customFields).filter(([id]) => !hidden.has(id)),
      ),
    }));
  }

  /** Active clients in the caller's scope. */
  async list(caller: Caller, query: ListClientsQuery): Promise<ClientPage> {
    const filters: Prisma.ClientWhereInput[] = [
      clientScope(caller),
      { archivedAt: null },
    ];
    if (query.status) filters.push({ status: query.status });
    if (query.approvalStatus) {
      filters.push({ approvalStatus: query.approvalStatus });
    }
    if (query.serviceType) filters.push({ serviceType: query.serviceType });
    if (query.feeRevision) {
      filters.push({
        feeRevisions: { some: decidablePendingRevision(caller) },
      });
    }
    if (query.managerId) filters.push({ managerId: query.managerId });
    assertCustomFilter(query);
    if (query.customField && query.customValue) {
      // A field hidden from the caller's role is unknown here, so its values cannot be read off the count (T-2421a).
      const defs = await liveFieldDefs(this.prisma, caller, 'CLIENT');
      filters.push(
        customFilterWhere(
          liveFieldOf(defs, query.customField, 'customField'),
          query.customValue,
        ),
      );
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const match: Prisma.ClientWhereInput[] = [
        { name: contains },
        { industry: contains },
        { city: contains },
        // A client is found by any city it hires in (T-2051, D-2130).
        { locations: { some: { city: contains } } },
        { gstin: contains },
      ];
      const code = parseClientCode(query.q);
      if (code !== null) match.push({ code });
      filters.push({ OR: match });
    }
    const where: Prisma.ClientWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.client.findMany({
        where,
        select: CLIENT_SELECT,
        orderBy: [ORDER_BY[query.sort], { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.client.count({ where }),
    ]);
    return {
      items: await this.toResponses(caller, rows),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One client in scope, archived or not (so links to it keep working). */
  async findOne(caller: Caller, id: string): Promise<ClientResponse> {
    const row = await this.prisma.client.findFirst({
      where: { AND: [{ id }, clientScope(caller)] },
      select: CLIENT_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return this.respond(caller, row);
  }

  /**
   * Adds a client. `db` is the caller's own transaction when the client is part of a bigger write
   * (an approved onboarding submission, T-830); without it the client is written in its own.
   *
   * A new client waits for approval and is not active until then (T-2052, D-2171, Excel FLOW-004): it starts
   * PENDING and On hold, and asking for Active is a 409. `importedApproved` is the data import's: a client
   * brought over from the old system is already working, so it starts approved with one trail row saying so.
   */
  async create(
    caller: Caller,
    dto: CreateClientDto,
    db?: Prisma.TransactionClient,
    importedApproved = false,
  ): Promise<ClientResponse> {
    if (!importedApproved && dto.status === 'ACTIVE') {
      throw new ConflictException(CLIENT_NOT_APPROVED_MESSAGE);
    }
    const managerId = managerIdFor(caller, dto.managerId);
    await this.assertActiveManager(caller, managerId);
    await assertMayOwnOnboarding(
      this.prisma,
      caller.agencyId,
      dto.onboardingOwnerId,
      managerId,
    );
    const {
      closingDate,
      contractStartsOn,
      contractEndsOn,
      locations,
      commercial: _commercial,
      customFields,
      ...fields
    } = dto;
    // A hidden or archived field is unknown, a 400 (T-2421, D-22407).
    const customDefs = customFields
      ? await liveFieldDefs(db ?? this.prisma, caller, 'CLIENT')
      : [];
    const customValues = applyCustomChanges(
      {},
      normalizeCustomChanges(customDefs, customFields ?? {}),
    );
    // Only a form save must fill the required fields (T-2425a); a create inside a bigger write (an import) never stops on one.
    if (!db) assertRequiredFilled(customDefs, customValues);
    assertContractOrder(contractStartsOn, contractEndsOn);
    const serviceType = dto.serviceType ?? 'RECRUITMENT';
    assertFieldsFitServiceType(serviceType, dto, 'PER_JOINING');
    const terms = startingTerms(caller, dto, serviceType);
    const payrollNoTerms = !terms && serviceType === 'PAYROLL_STAFFING';
    // A bare fee on a payroll client would sit on the placeholder model as a per-head rate nobody approved (T-2344c).
    if (payrollNoTerms && dto.feePaise != null) {
      throw new BadRequestException(PAYROLL_FEE_NEEDS_TERMS);
    }
    assertOneSourcingFee(dto.sourcingFeePaise, dto.sourcingFeeBasisPoints);
    assertSourcingBasisHasPercent(
      dto.sourcingFeeCtcBasis,
      dto.sourcingFeeBasisPoints,
    );
    await this.assertServiceTypeAllowed(caller, dto.serviceType, null);
    // The first change row (null -> manager and status) is written with the client (D-062).
    const write = async (tx: Prisma.TransactionClient) => {
      const created = await tx.client.create({
        data: {
          ...fields,
          customFields: customValues,
          ...(importedApproved
            ? {
                approvalStatus: 'APPROVED' as const,
                approvalDecidedById: caller.id,
                approvalDecidedAt: new Date(),
              }
            : {
                approvalStatus: 'PENDING' as const,
                status: fields.status ?? 'ON_HOLD',
              }),
          // Starting terms (T-2344) go on the row; the snapshot and the baseline revision below read them.
          ...(terms
            ? {
                commercialModel: terms.model,
                feePaise: terms.feePaise,
                feeBasisPoints: terms.feeBasisPoints,
                minFeePaise: terms.minFeePaise,
                feeBase: terms.feeBase,
                feeRules: rulesJson(terms) ?? undefined,
              }
            : payrollNoTerms
              ? // A payroll client without terms holds a payroll-family placeholder, never the FLAT default (T-2344c, D-22344c).
                { commercialModel: PAYROLL_PLACEHOLDER_MODEL }
              : {}),
          agencyId: caller.agencyId,
          managerId,
          createdById: caller.id,
          closingDate: toDbDate(closingDate),
          contractStartsOn: toDbDate(contractStartsOn),
          contractEndsOn: toDbDate(contractEndsOn),
          locations: locations?.length
            ? { create: locations.map(locationRow) }
            : undefined,
        },
        select: CLIENT_SELECT,
      });
      await tx.clientChange.create({
        data: {
          clientId: created.id,
          toManagerId: managerId,
          toStatus: created.status,
          toContractStartsOn: created.contractStartsOn,
          toContractEndsOn: created.contractEndsOn,
          changedById: caller.id,
        },
      });
      // A named onboarding owner is logged from none (T-2103, D-2262).
      if (created.onboardingOwner) {
        await tx.onboardingOwnerChange.create({
          data: {
            agencyId: caller.agencyId,
            clientId: created.id,
            toOwnerId: created.onboardingOwner.id,
            changedById: caller.id,
          },
        });
      }
      if (importedApproved) {
        await tx.clientApprovalChange.create({
          data: {
            clientId: created.id,
            fromStatus: 'PENDING',
            toStatus: 'APPROVED',
            reason: IMPORTED_APPROVAL_REASON,
            changedById: caller.id,
          },
        });
      }
      // The starting terms are the first snapshot (D-268). A payroll client without terms has none until terms are set
      // (version 0, T-2344c, D-22344c), so no recruitment-family terms are ever recorded for it.
      if (!payrollNoTerms) await recordSnapshot(tx, created.id, caller.id);
      // Given terms are billed from the first day: the baseline revision holds them from the creation day (T-2344, D-337).
      if (terms) await this.revisions.ensureBaseline(tx, created.id);
      // The Owners and the client's Manager are told of the new client (T-2452, D-22452).
      await notifyActivity(tx, caller, {
        kind: 'CLIENT_CREATED',
        message: (by) => `${by} added the client ${created.name}.`,
        userIds: [managerId],
        clientId: created.id,
      });
      return created;
    };
    const row = db ? await write(db) : await this.prisma.$transaction(write);
    return this.respond(caller, row, db);
  }

  async update(
    caller: EditCaller,
    id: string,
    dto: UpdateClientDto,
  ): Promise<ClientResponse> {
    const current = await this.editable(caller, id);
    await this.assertServiceTypeAllowed(
      caller,
      dto.serviceType,
      current.serviceType,
    );
    const managerId = managerIdFor(caller, dto.managerId, current.managerId);
    if (managerId !== current.managerId) {
      await this.assertActiveManager(caller, managerId);
    }
    // A named onboarding owner is checked against the manager the client will have (T-1715).
    await assertMayOwnOnboarding(
      this.prisma,
      caller.agencyId,
      dto.onboardingOwnerId,
      managerId,
    );
    const {
      closingDate,
      contractStartsOn,
      contractEndsOn,
      feePaise: newFee,
      feeChangeReason,
      locations,
      customFields,
      ...fields
    } = dto;
    const customDefs = customFields
      ? await liveFieldDefs(this.prisma, caller, 'CLIENT')
      : [];
    const customChanges = normalizeCustomChanges(
      customDefs,
      customFields ?? {},
    );
    const row = await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. Two edits at once would otherwise both log
      // the same `from` (the same reason as `EmployeesService.setSalary`).
      const [before] = await tx.$queryRaw<
        {
          managerId: string;
          status: ClientStatus;
          feePaise: number | null;
          sourcingFeePaise: number | null;
          sourcingFeeBasisPoints: number | null;
          sourcingFeeCtcBasis: ClientSourcingFeeBasis | null;
          feeCtcBasis: ClientFeeCtcBasis | null;
          contractStartsOn: string | null;
          contractEndsOn: string | null;
          onboardingOwnerId: string | null;
          customFields: Prisma.JsonValue;
        }[]
      >`
        SELECT "managerId", "status", "onboardingOwnerId", "feePaise", "sourcingFeePaise", "sourcingFeeBasisPoints", "sourcingFeeCtcBasis"::text AS "sourcingFeeCtcBasis", "feeCtcBasis"::text AS "feeCtcBasis", "contractStartsOn"::text AS "contractStartsOn",
          "contractEndsOn"::text AS "contractEndsOn", "customFields"
        FROM "clients"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!before) throw new NotFoundException(NOT_FOUND);
      // Merged under the row lock, so two edits of different custom fields both land (T-2421). An edit that carries
      // `customFields` (the form does, even empty) must leave every required one filled (T-2425a).
      const customValues = applyCustomChanges(
        before.customFields,
        customChanges,
      );
      assertRequiredFilled(customDefs, customValues);
      // An unapproved client is not made active (T-1914, D-1914): approval comes first.
      if (dto.status === 'ACTIVE' && before.status !== 'ACTIVE') {
        const approval = await tx.client.findUniqueOrThrow({
          where: { id },
          select: { approvalStatus: true },
        });
        if (approval.approvalStatus !== 'APPROVED') {
          throw new ConflictException(CLIENT_NOT_APPROVED_MESSAGE);
        }
      }
      const commercialBefore = await tx.client.findUniqueOrThrow({
        where: { id },
        select: COMMERCIAL_FIELDS_SELECT,
      });
      // Recruitment-only fields on a Payroll Staffing client (T-2344, D-22344): the body's values; on a change of type
      // to Payroll Staffing, the stored ones the body leaves in place too. An unrelated edit never trips on old values.
      const typeAfter = dto.serviceType ?? commercialBefore.serviceType;
      const becomesPayroll =
        typeAfter === 'PAYROLL_STAFFING' &&
        commercialBefore.serviceType !== 'PAYROLL_STAFFING';
      assertFieldsFitServiceType(
        typeAfter,
        becomesPayroll
          ? {
              feeModel: dto.feeModel,
              targetJoinings:
                dto.targetJoinings === undefined
                  ? commercialBefore.targetJoinings
                  : dto.targetJoinings,
              replacementDeadlineDays:
                dto.replacementDeadlineDays === undefined
                  ? commercialBefore.replacementDeadlineDays
                  : dto.replacementDeadlineDays,
              replacementConditions:
                dto.replacementConditions === undefined
                  ? commercialBefore.replacementConditions
                  : dto.replacementConditions,
            }
          : dto,
        commercialBefore.feeModel,
      );
      // A body that names only one date is checked against the stored other one, under the lock.
      assertContractOrder(
        contractStartsOn === undefined
          ? before.contractStartsOn
          : contractStartsOn,
        contractEndsOn === undefined ? before.contractEndsOn : contractEndsOn,
      );
      // A body that names one kind of sourcing fee is checked against the stored other one.
      assertOneSourcingFee(
        dto.sourcingFeePaise === undefined
          ? before.sourcingFeePaise
          : dto.sourcingFeePaise,
        dto.sourcingFeeBasisPoints === undefined
          ? before.sourcingFeeBasisPoints
          : dto.sourcingFeeBasisPoints,
      );
      assertSourcingBasisHasPercent(
        dto.sourcingFeeCtcBasis === undefined
          ? before.sourcingFeeCtcBasis
          : dto.sourcingFeeCtcBasis,
        dto.sourcingFeeBasisPoints === undefined
          ? before.sourcingFeeBasisPoints
          : dto.sourcingFeeBasisPoints,
      );
      // The scope check in `editable` ran before this lock. If the Owner moved the client in
      // between, this edit (a Manager's, say) is no longer allowed and must not write back the
      // manager it read (the pattern of `EmployeesService.lockUnchanged`). The Owner's right to
      // edit never depends on the manager, so an Owner edit that names no manager (a status-only
      // PATCH, say) is allowed behind a reassignment: it writes no manager and logs the locked
      // one (T-462). A named manager, or any non-Owner caller, still depends on what was read.
      const dependsOnManager =
        !isOwner(caller.role) || dto.managerId !== undefined;
      if (dependsOnManager && before.managerId !== current.managerId) {
        throw new ConflictException(CHANGED);
      }
      // A first change of the fee keeps the terms it replaces as the baseline of the history (D-336).
      // Only the Owner changes the fee at once; anyone else's new fee waits as a PENDING revision (T-1040, D-954).
      const askForFee =
        !isOwner(caller.role) &&
        newFee !== undefined &&
        newFee !== before.feePaise;
      if (newFee !== undefined && !askForFee)
        await this.revisions.ensureBaseline(tx, id);
      // The Owner's new fee must still price the client: a per-head or retainer model needs an amount (T-2507).
      if (newFee !== undefined && !askForFee && newFee !== before.feePaise) {
        const problem = commercialTermsError({
          ...termsOf(
            await tx.client.findUniqueOrThrow({
              where: { id },
              select: FEE_TERMS_SELECT,
            }),
          ),
          feePaise: newFee,
        });
        if (problem) throw new BadRequestException(problem);
      }
      // The list is replaced as a whole (the pattern of a vendor's working locations, D-2011).
      if (locations !== undefined) {
        await tx.clientLocation.deleteMany({ where: { clientId: id } });
        await tx.clientLocation.createMany({
          data: locations.map((l) => ({ clientId: id, ...locationRow(l) })),
        });
      }
      let updated = await tx.client.update({
        where: { id },
        data: {
          ...fields,
          ...(Object.keys(customChanges).length > 0 && {
            customFields: customValues,
          }),
          feePaise: askForFee ? undefined : newFee,
          // Left out when the body names no manager, so an edit that runs behind another
          // edit's lock can't write back the manager it read before waiting.
          managerId: dto.managerId === undefined ? undefined : managerId,
          closingDate: toDbDate(closingDate),
          contractStartsOn: toDbDate(contractStartsOn),
          contractEndsOn: toDbDate(contractEndsOn),
        },
        select: CLIENT_SELECT,
      });
      if (askForFee) {
        // The terms in force today, not the row: the row lags when a revision started since the last sync.
        const due = await this.revisions.inForce(id, indiaDay(new Date()), tx);
        const live =
          due?.terms ??
          termsOf(
            await tx.client.findUniqueOrThrow({
              where: { id },
              select: FEE_TERMS_SELECT,
            }),
          );
        const terms = { ...live, feePaise: newFee };
        const problem = commercialTermsError(terms);
        if (problem) throw new BadRequestException(problem);
        await this.revisions.createPending(
          tx,
          caller,
          id,
          terms,
          indiaDay(new Date()),
          'Asked on the client record.',
        );
      }
      // A changed onboarding owner leaves who, when, before and after (T-2103, D-2262).
      const ownerAfter = updated.onboardingOwner?.id ?? null;
      if (ownerAfter !== before.onboardingOwnerId) {
        await tx.onboardingOwnerChange.create({
          data: {
            agencyId: caller.agencyId,
            clientId: id,
            fromOwnerId: before.onboardingOwnerId,
            toOwnerId: ownerAfter,
            changedById: caller.id,
          },
        });
      }
      // Every changed commercial field leaves a before and after row (T-1914, D-1914).
      // An approved client goes back to pending with the diff on its approval trail (T-2052, D-2171).
      const sentBack = await writeCommercialEdits(tx, {
        clientId: id,
        rows: commercialEditRows(commercialBefore, updated),
        reason: feeChangeReason || null,
        changedById: caller.id,
      });
      if (sentBack) {
        updated = await tx.client.findUniqueOrThrow({
          where: { id },
          select: CLIENT_SELECT,
        });
      }
      // A changed sourcing fee or fee basis leaves who, when, before, after and why (T-1721, D-1721).
      // No approval step: the Excel asks for a record only; pending Owner sign-off.
      const feeEdit = feeEditOf(before, updated);
      if (feeEdit) {
        await tx.clientFeeEdit.create({
          data: {
            clientId: id,
            ...feeEdit,
            reason: feeChangeReason || null,
            changedById: caller.id,
          },
        });
      }
      // The flat amount is part of the commercial terms: a new one is a snapshot too (D-268).
      if (updated.feePaise !== before.feePaise) {
        await recordSnapshot(tx, id, caller.id);
        // The Owner's direct change settles any request still waiting, so an approval can't revert it.
        await this.revisions.cancelPending(
          tx,
          caller,
          id,
          "Replaced by the Owner's change on the client record.",
        );
        // Billing reads the fee in force from the dated revisions (D-337), so this change is one too.
        const live = await tx.client.findUniqueOrThrow({
          where: { id },
          select: FEE_TERMS_SELECT,
        });
        await this.revisions.recordApprovedToday(
          tx,
          id,
          termsOf(live),
          caller,
          'Changed on the client record.',
        );
      }
      // Only a different manager, status or contract date is a change worth a row (D-062, D-113).
      const startsOn = fromDbDate(updated.contractStartsOn);
      const endsOn = fromDbDate(updated.contractEndsOn);
      if (
        updated.manager.id !== before.managerId ||
        updated.status !== before.status ||
        startsOn !== before.contractStartsOn ||
        endsOn !== before.contractEndsOn
      ) {
        await tx.clientChange.create({
          data: {
            clientId: id,
            fromManagerId: before.managerId,
            toManagerId: updated.manager.id,
            fromStatus: before.status,
            toStatus: updated.status,
            fromContractStartsOn: toDbDate(before.contractStartsOn),
            toContractStartsOn: updated.contractStartsOn,
            fromContractEndsOn: toDbDate(before.contractEndsOn),
            toContractEndsOn: updated.contractEndsOn,
            changedById: caller.id,
          },
        });
      }
      return updated;
    });
    return this.respond(caller, row);
  }

  /**
   * Approves or rejects a client's onboarding (T-831, F-098, D-222). Owner, or the Manager who runs
   * the client (`editable` applies the scope). A rejection needs a reason; deciding the status the
   * client already has is a 409, and so is a decision that lost a race with another one. The
   * decision and its trail row (D-224) are written together.
   */
  async decideApproval(
    caller: Caller,
    id: string,
    dto: DecideClientApprovalDto,
  ): Promise<ClientResponse> {
    const scoped = await this.editable(caller, id);
    const reason = dto.reason || null;
    if (dto.decision === 'REJECTED' && !reason) {
      throw new BadRequestException('Say why the client is rejected.');
    }
    const row = await this.prisma.$transaction(async (tx) => {
      // The scope check in `editable` ran before this lock. If the Owner moved the client in
      // between, a Manager's decision is no longer allowed. The Owner's never depends on the manager.
      await lockClient(tx, id);
      const before = await tx.client.findFirst({
        where: { id, archivedAt: null },
        select: {
          approvalStatus: true,
          status: true,
          managerId: true,
          contractStartsOn: true,
          contractEndsOn: true,
        },
      });
      if (!before) throw new NotFoundException(NOT_FOUND);
      if (!isOwner(caller.role) && before.managerId !== scoped.managerId) {
        throw new ConflictException(CHANGED);
      }
      if (before.approvalStatus === dto.decision) {
        throw new ConflictException(
          `This client is already ${dto.decision === 'APPROVED' ? 'approved' : 'rejected'}.`,
        );
      }
      // Compare-and-set on the status read above, so two decisions at once log one `from` each.
      const { count } = await tx.client.updateMany({
        where: { id, archivedAt: null, approvalStatus: before.approvalStatus },
        data: {
          approvalStatus: dto.decision,
          approvalDecidedById: caller.id,
          approvalDecidedAt: new Date(),
          approvalReason: dto.decision === 'REJECTED' ? reason : null,
        },
      });
      if (count === 0) throw new ConflictException(CHANGED);
      await tx.clientApprovalChange.create({
        data: {
          clientId: id,
          fromStatus: before.approvalStatus,
          toStatus: dto.decision,
          reason: dto.decision === 'REJECTED' ? reason : null,
          changedById: caller.id,
        },
      });
      // A new client activates on its first approval (T-2052, D-2171, Excel FLOW-004). One that was approved
      // before (a commercial change sent it back) keeps the status people gave it.
      if (
        dto.decision === 'APPROVED' &&
        before.status === 'ON_HOLD' &&
        !(await this.wasEverApproved(tx, id))
      ) {
        await tx.client.update({ where: { id }, data: { status: 'ACTIVE' } });
        await tx.clientChange.create({
          data: {
            clientId: id,
            fromManagerId: before.managerId,
            toManagerId: before.managerId,
            fromStatus: before.status,
            toStatus: 'ACTIVE',
            fromContractStartsOn: before.contractStartsOn,
            toContractStartsOn: before.contractStartsOn,
            fromContractEndsOn: before.contractEndsOn,
            toContractEndsOn: before.contractEndsOn,
            changedById: caller.id,
          },
        });
      }
      return tx.client.findUniqueOrThrow({
        where: { id },
        select: CLIENT_SELECT,
      });
    });
    return this.respond(caller, row);
  }

  /**
   * Whether the client was approved before this decision: a trail row to or from APPROVED other than the one just
   * written. A client approved before T-831 has no row but is never pending without a commercial change, which writes one.
   */
  private async wasEverApproved(
    tx: Prisma.TransactionClient,
    clientId: string,
  ): Promise<boolean> {
    const approvals = await tx.clientApprovalChange.count({
      where: {
        clientId,
        OR: [{ toStatus: 'APPROVED' }, { fromStatus: 'APPROVED' }],
      },
    });
    return approvals > 1;
  }

  /** The approval trail of one client in scope, newest first, paginated (D-224). */
  async approvalChanges(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<ClientApprovalChangePage> {
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id }, clientScope(caller)] },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.ClientApprovalChangeWhereInput = { clientId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientApprovalChange.findMany({
        where,
        select: {
          id: true,
          fromStatus: true,
          toStatus: true,
          reason: true,
          changedBy: PERSON,
          createdAt: true,
          commercialEdits: {
            select: { field: true, fromValue: true, toValue: true },
            orderBy: { id: 'asc' },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientApprovalChange.count({ where }),
    ]);
    // The diff holds client rates: only the fee roles see it (Excel FLOW-016, D-2170).
    const seeDiff = canSeeClientFee(caller.role);
    return {
      items: rows.map(({ createdAt, commercialEdits, ...row }) => ({
        ...row,
        changes: seeDiff ? commercialEdits : [],
        createdAt: createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The sourcing fee and fee basis edits of one client in scope, newest first, paginated (T-1721). */
  async feeEdits(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<ClientFeeEditPage> {
    // Sourcing fee before and after values are client revenue: management and finance only (Excel FLOW-016).
    // Checked on the role, not the permission, so a grant of `clients.view` to another role cannot open it.
    if (
      !(CLIENT_FEE_HISTORY_ROLES as readonly string[]).includes(caller.role)
    ) {
      throw new ForbiddenException(
        'The fee history is for the Owner, Managers and Accounts.',
      );
    }
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id }, clientScope(caller)] },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.ClientFeeEditWhereInput = { clientId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientFeeEdit.findMany({
        where,
        select: {
          id: true,
          fromSourcingFeePaise: true,
          toSourcingFeePaise: true,
          fromSourcingFeeBasisPoints: true,
          toSourcingFeeBasisPoints: true,
          fromFeeCtcBasis: true,
          toFeeCtcBasis: true,
          fromSourcingFeeCtcBasis: true,
          toSourcingFeeCtcBasis: true,
          reason: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientFeeEdit.count({ where }),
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

  /** Every commercial field edit of one client in scope, newest first, paginated (T-1914). Owner, Manager and Accounts only. */
  async commercialEdits(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<ClientCommercialEditPage> {
    if (
      !(CLIENT_FEE_HISTORY_ROLES as readonly string[]).includes(caller.role)
    ) {
      throw new ForbiddenException(
        'The commercial change log is for the Owner, Managers and Accounts.',
      );
    }
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id }, clientScope(caller)] },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.ClientCommercialEditWhereInput = { clientId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientCommercialEdit.findMany({
        where,
        select: {
          id: true,
          field: true,
          fromValue: true,
          toValue: true,
          reason: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientCommercialEdit.count({ where }),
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

  /** The manager and status log of one client in scope, newest first, paginated (D-062). */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<ClientChangePage> {
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id }, clientScope(caller)] },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.ClientChangeWhereInput = { clientId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientChange.findMany({
        where,
        select: {
          id: true,
          fromManager: PERSON,
          toManager: PERSON,
          fromStatus: true,
          toStatus: true,
          fromContractStartsOn: true,
          toContractStartsOn: true,
          fromContractEndsOn: true,
          toContractEndsOn: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientChange.count({ where }),
    ]);
    return {
      items: rows.map(
        ({
          createdAt,
          fromContractStartsOn,
          toContractStartsOn,
          fromContractEndsOn,
          toContractEndsOn,
          ...row
        }) => ({
          ...row,
          fromContractStartsOn: fromDbDate(fromContractStartsOn),
          toContractStartsOn: fromDbDate(toContractStartsOn),
          fromContractEndsOn: fromDbDate(fromContractEndsOn),
          toContractEndsOn: fromDbDate(toContractEndsOn),
          createdAt: createdAt.toISOString(),
        }),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Archives a client (never deletes), recording who did it in the same write (T-461, D-068).
   * Its contacts stay as they are; its pending covers are cancelled and its active ones end in the same transaction. Archived in between (a second archive at once) is a 404, so
   * the first archive's time and person are never overwritten.
   */
  async archive(caller: Caller, id: string): Promise<ClientResponse> {
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.client.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: new Date(), archivedById: caller.id },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      // Its manager covers end with it: the runner skips an archived client for good.
      await this.covers.endAllForArchive(tx, id);
    });
    const row = await this.prisma.client.findUniqueOrThrow({
      where: { id },
      select: CLIENT_SELECT,
    });
    return this.respond(caller, row);
  }

  /** An active client the caller may change (`clientWriteScope`, not the read scope), or 404. Writes start here. */
  private async editable(caller: Caller, id: string) {
    const row = await this.prisma.client.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, clientWriteScope(caller)] },
      select: { id: true, managerId: true, serviceType: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  /**
   * `BOTH` is offered only when the Owner turned on `clients.allowBothServiceType` (T-1642). A
   * client already on BOTH may be saved unchanged, so turning the setting off strands no one.
   */
  private async assertServiceTypeAllowed(
    caller: Pick<Caller, 'agencyId'>,
    next: ClientServiceType | undefined,
    current: ClientServiceType | null,
  ) {
    if (next !== 'BOTH' || current === 'BOTH') return;
    if (
      await this.settings.get('clients.allowBothServiceType', caller.agencyId)
    )
      return;
    throw new BadRequestException(
      'The Both services type is off. Ask the Owner to turn it on in Configuration.',
    );
  }

  /** A client is run by an active Manager or the Owner (D-016). */
  private async assertActiveManager(caller: Caller, id: string) {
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
        'Choose an active manager or the Owner to run this client.',
      );
    }
  }
}
