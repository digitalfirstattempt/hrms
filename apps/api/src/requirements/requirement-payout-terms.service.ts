import {
  canManage,
  isRecruiter,
  PAYOUT_TERM_KINDS,
  payoutTermError,
  type PayoutSlabTier,
  type PayoutTermValues,
} from '@fa/shared';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { requirementScope } from '../common/data-scope.js';
import { indiaDay } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  payoutMarginOf,
  REQUIREMENT_MARGIN_SELECT,
  requirementClientFee,
  type RequirementClientFee,
} from './payout-margin.js';
import {
  MAX_UNSET_RECRUITERS,
  MAX_UNSET_VENDORS,
} from './dto/requirement-payout-term.dto.js';
import type {
  PayoutTermValueResponse,
  RequirementPayoutTermChangePage,
  RequirementPayoutTermPage,
  RequirementPayoutTermResponse,
  SamePayoutTermResult,
  SetPayoutTermDto,
  SetSamePayoutTermDto,
} from './dto/requirement-payout-term.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Tx = Prisma.TransactionClient;
type Party = { userId: string } | { vendorId: string };

const NOT_FOUND = 'This requirement was not found.';
const MANAGER_ONLY =
  'Only the Owner or a Manager can set what a recruiter or vendor earns.';
const NOT_ASSIGNED_USER =
  'Assign this person to the requirement before setting their incentive.';
const NOT_ASSIGNED_VENDOR =
  'Share the requirement with this vendor before setting their payout.';

const NO_HISTORY = 'You do not have permission to do this.';
const NOBODY_TO_SET =
  'Assign a recruiter or share the requirement with a vendor first.';
/** Far above any real assignment list; keeps the bulk read bounded. */
const MAX_BULK_PARTIES = 500;

const TERM_SELECT = {
  id: true,
  kind: true,
  amountPaise: true,
  basisPoints: true,
  slabs: true,
  updatedAt: true,
  user: { select: { id: true, name: true, role: true } },
  vendor: { select: { id: true, name: true } },
} as const;

type TermRow = Prisma.RequirementPayoutTermGetPayload<{
  select: typeof TERM_SELECT;
}>;

/** Slabs are stored as JSON; read them back as sorted tiers. */
export function slabsOf(
  value: Prisma.JsonValue | null,
): PayoutSlabTier[] | null {
  if (!Array.isArray(value)) return null;
  const tiers: PayoutSlabTier[] = [];
  for (const raw of value) {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const { fromJoinings, amountPaise } = raw;
      if (typeof fromJoinings === 'number' && typeof amountPaise === 'number') {
        tiers.push({ fromJoinings, amountPaise });
      }
    }
  }
  return tiers.sort((a, b) => a.fromJoinings - b.fromJoinings);
}

/** A saved term (the response form) against the client fee; null without a fee or for a term that cannot be priced. */
function marginOfResponse(
  term: RequirementPayoutTermResponse,
  fee: RequirementClientFee,
): RequirementPayoutTermResponse['margin'] {
  return payoutMarginOf(
    {
      kind: term.kind,
      amountPaise: term.amountPaise,
      basisPoints: term.basisPoints,
      slabs: term.slabs,
    },
    fee.clientFeePaise,
  );
}

/** A term as the API sends it; `margin` is filled only for the Owner and a Manager (T-2431), in `withMargin`. */
export function toResponse(row: TermRow): RequirementPayoutTermResponse {
  return {
    margin: null,
    id: row.id,
    user: row.user,
    vendor: row.vendor,
    kind: row.kind,
    amountPaise: row.amountPaise,
    basisPoints: row.basisPoints,
    slabs: slabsOf(row.slabs),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The values a term is saved with: the field of its kind only, tiers sorted. */
export function termValues(dto: SetPayoutTermDto): PayoutTermValues {
  return {
    kind: dto.kind,
    amountPaise: dto.amountPaise ?? null,
    basisPoints: dto.basisPoints ?? null,
    slabs: dto.slabs?.length
      ? [...dto.slabs]
          .map((s) => ({
            fromJoinings: s.fromJoinings,
            amountPaise: s.amountPaise,
          }))
          .sort((a, b) => a.fromJoinings - b.fromJoinings)
      : null,
  };
}

/**
 * Whose terms a caller reads (Excel FLOW-016): the Owner and a Manager read every term of a requirement
 * in their scope, anyone else only the rows naming them. A vendor term is never part of a non-manager read.
 */
export function readableTermsWhere(
  caller: Pick<Caller, 'id' | 'role'>,
  requirementId: string,
): Prisma.RequirementPayoutTermWhereInput {
  return canManage(caller.role)
    ? { requirementId }
    : { requirementId, userId: caller.id };
}

function snapshot(row: {
  kind: string;
  amountPaise: number | null;
  basisPoints: number | null;
  slabs: Prisma.JsonValue | null;
}): Prisma.InputJsonValue {
  return {
    kind: row.kind,
    amountPaise: row.amountPaise,
    basisPoints: row.basisPoints,
    slabs: row.slabs as Prisma.InputJsonValue | null,
  };
}

/** Two term values are the same term: kind, amount, percent and tiers (empty tiers are none). */
export function sameTerm(
  a: PayoutTermValues,
  b: Pick<TermRow, 'kind' | 'amountPaise' | 'basisPoints' | 'slabs'>,
): boolean {
  const aSlabs = a.slabs?.length ? a.slabs : null;
  const bTiers = slabsOf(b.slabs);
  const bSlabs = bTiers?.length ? bTiers : null;
  return (
    a.kind === b.kind &&
    a.amountPaise === b.amountPaise &&
    a.basisPoints === b.basisPoints &&
    JSON.stringify(aSlabs) === JSON.stringify(bSlabs)
  );
}

/** A stored change snapshot (`fromValue` / `toValue`) read back; null for none or a malformed one. */
export function termValueOf(
  value: Prisma.JsonValue | null,
): PayoutTermValueResponse | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = PAYOUT_TERM_KINDS.find((k) => k === value.kind);
  if (!kind) return null;
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  return {
    kind,
    amountPaise: num(value.amountPaise),
    basisPoints: num(value.basisPoints),
    slabs: slabsOf(value.slabs ?? null),
  };
}

/**
 * Whose term history a caller reads: the Owner and a Manager every change on the requirement, a Recruiter only the
 * changes of their own term (never a vendor's), everyone else none (403 in the service).
 */
export function readableChangesWhere(
  caller: Pick<Caller, 'id' | 'role'>,
  requirementId: string,
): Prisma.RequirementPayoutTermChangeWhereInput | null {
  if (canManage(caller.role)) return { requirementId };
  if (isRecruiter(caller.role)) return { requirementId, userId: caller.id };
  return null;
}

/**
 * Removes the term of a person or vendor who is taken off a requirement, and logs it. Called by the two
 * unassign paths inside their own transaction, so a stale term can never come back with a later assignment.
 */
export async function clearPayoutTermIn(
  tx: Tx,
  requirementId: string,
  party: Party,
  changedById: string,
): Promise<void> {
  const term = await tx.requirementPayoutTerm.findFirst({
    where: { requirementId, ...party },
  });
  if (!term) return;
  await tx.requirementPayoutTerm.deleteMany({ where: { id: term.id } });
  await tx.requirementPayoutTermChange.create({
    data: {
      requirementId,
      ...party,
      fromValue: snapshot(term),
      toValue: Prisma.DbNull,
      changedById,
      termId: null,
    },
  });
}

/**
 * Per-assignment recruiter incentive and vendor payout (T-1733, Excel FLOW-014, FLOW-015, FLOW-016).
 * The Owner and a Manager set and read them; a recruiter reads only their own, so the client's revenue
 * and other people's rates stay private. Nothing here is the client's fee. Setting what is actually
 * earned from a joining stays with the incentive and vendor payout engines.
 */
@Injectable()
export class RequirementPayoutTermsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  /**
   * The client's fee for one joining on the requirement (T-2431, CH-04), the same fee chain the raise uses. The
   * requirement must be in the caller's scope (404). Warning data only: it never blocks a save.
   */
  private async clientFeeOf(
    caller: Caller,
    requirementId: string,
  ): Promise<RequirementClientFee> {
    const requirement = await this.prisma.requirement.findFirst({
      where: { AND: [{ id: requirementId }, requirementScope(caller)] },
      select: REQUIREMENT_MARGIN_SELECT,
    });
    if (!requirement) throw new NotFoundException(NOT_FOUND);
    const terms = await this.revisions.applyInForce(
      [requirement.client],
      indiaDay(new Date()),
    );
    return requirementClientFee(
      requirement,
      terms.get(requirement.client.id) ?? null,
    );
  }

  /** A saved term with its margin against the client fee, for the Owner and a Manager who just set it. */
  private async withMargin(
    caller: Caller,
    requirementId: string,
    term: RequirementPayoutTermResponse,
  ): Promise<RequirementPayoutTermResponse> {
    const fee = await this.clientFeeOf(caller, requirementId);
    return { ...term, margin: marginOfResponse(term, fee) };
  }

  async list(
    caller: Caller,
    requirementId: string,
    query: PaginationQuery,
  ): Promise<RequirementPayoutTermPage> {
    await this.visible(caller, requirementId, false);
    const where = readableTermsWhere(caller, requirementId);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementPayoutTerm.findMany({
        where,
        select: TERM_SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementPayoutTerm.count({ where }),
    ]);
    // Vendors shared on the job with no term yet, so a Manager can set the first one (T-2124). Never for others.
    const shared = canManage(caller.role)
      ? await this.prisma.vendorRequirement.findMany({
          where: {
            requirementId,
            vendor: { requirementPayoutTerms: { none: { requirementId } } },
          },
          select: { vendor: { select: { id: true, name: true } } },
          orderBy: [{ vendor: { name: 'asc' } }, { vendorId: 'asc' }],
          take: MAX_UNSET_VENDORS,
        })
      : [];
    // The same for the recruiters on the job (T-2140): compared with every term here, never with one page of them.
    const assigned = canManage(caller.role)
      ? await this.prisma.requirementAssignment.findMany({
          where: {
            requirementId,
            user: { payoutTermsFor: { none: { requirementId } } },
          },
          select: { user: { select: { id: true, name: true, role: true } } },
          orderBy: [{ user: { name: 'asc' } }, { userId: 'asc' }],
          take: MAX_UNSET_RECRUITERS,
        })
      : [];
    const vendorCount = canManage(caller.role)
      ? await this.prisma.vendorRequirement.count({ where: { requirementId } })
      : 0;
    // The client's fee and each term's margin are for the Owner and a Manager only: client revenue stays private (FLOW-016).
    const fee = canManage(caller.role)
      ? await this.clientFeeOf(caller, requirementId)
      : null;
    return {
      items: rows.map((row) => {
        const term = toResponse(row);
        return fee ? { ...term, margin: marginOfResponse(term, fee) } : term;
      }),
      clientFee: fee,
      unsetRecruiters: assigned.map((a) => a.user),
      unsetVendors: shared.map((s) => s.vendor),
      vendorCount,
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The history of the payout terms on a requirement, newest first (who, when, holder, from and to). It carries no
   * margin and no client fee, so a Recruiter's own history never shows client revenue.
   */
  async changes(
    caller: Caller,
    requirementId: string,
    query: PaginationQuery,
  ): Promise<RequirementPayoutTermChangePage> {
    const where = readableChangesWhere(caller, requirementId);
    if (!where) throw new ForbiddenException(NO_HISTORY);
    await this.visible(caller, requirementId, false);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementPayoutTermChange.findMany({
        where,
        select: {
          id: true,
          userId: true,
          vendorId: true,
          fromValue: true,
          toValue: true,
          createdAt: true,
          changedBy: { select: { id: true, name: true, role: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementPayoutTermChange.count({ where }),
    ]);
    const userIds = [
      ...new Set(rows.flatMap((r) => (r.userId ? [r.userId] : []))),
    ];
    const vendorIds = [
      ...new Set(rows.flatMap((r) => (r.vendorId ? [r.vendorId] : []))),
    ];
    // Holder names through the caller's agency, so a name never comes from another agency (T-822).
    const agency =
      userIds.length || vendorIds.length
        ? await this.prisma.agency.findUnique({
            where: { id: caller.agencyId },
            select: {
              users: {
                where: { id: { in: userIds } },
                select: { id: true, name: true, role: true },
              },
              vendors: {
                where: { id: { in: vendorIds } },
                select: { id: true, name: true },
              },
            },
          })
        : null;
    const users = new Map((agency?.users ?? []).map((u) => [u.id, u]));
    const vendors = new Map((agency?.vendors ?? []).map((v) => [v.id, v]));
    return {
      items: rows.map((r) => ({
        id: r.id,
        user: (r.userId && users.get(r.userId)) || null,
        vendor: (r.vendorId && vendors.get(r.vendorId)) || null,
        from: termValueOf(r.fromValue),
        to: termValueOf(r.toValue),
        changedBy: r.changedBy,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Saves the term whatever its margin; a negative margin is a warning for the web, never a refusal (T-2431). */
  async setForUser(
    caller: Caller,
    requirementId: string,
    userId: string,
    dto: SetPayoutTermDto,
  ): Promise<RequirementPayoutTermResponse> {
    const saved = await this.set(caller, requirementId, { userId }, dto);
    return this.withMargin(caller, requirementId, saved);
  }

  async setForVendor(
    caller: Caller,
    requirementId: string,
    vendorId: string,
    dto: SetPayoutTermDto,
  ): Promise<RequirementPayoutTermResponse> {
    const saved = await this.set(caller, requirementId, { vendorId }, dto);
    return this.withMargin(caller, requirementId, saved);
  }

  clearForUser(
    caller: Caller,
    requirementId: string,
    userId: string,
  ): Promise<void> {
    return this.clear(caller, requirementId, { userId });
  }

  clearForVendor(
    caller: Caller,
    requirementId: string,
    vendorId: string,
  ): Promise<void> {
    return this.clear(caller, requirementId, { vendorId });
  }

  /**
   * "Same for all": one term for every recruiter and/or vendor on the requirement now. The term is checked
   * before anything is written; each party then goes through the normal set, so every change is audited.
   */
  async setForAll(
    caller: Caller,
    requirementId: string,
    dto: SetSamePayoutTermDto,
  ): Promise<SamePayoutTermResult> {
    this.assertManager(caller);
    const problem = payoutTermError(termValues(dto));
    if (problem) throw new BadRequestException(problem);
    await this.visible(caller, requirementId, true);
    const parties: Party[] = [];
    if (dto.applyTo !== 'VENDORS') {
      const users = await this.prisma.requirementAssignment.findMany({
        where: { requirementId },
        select: { userId: true },
        take: MAX_BULK_PARTIES,
      });
      parties.push(...users.map((u) => ({ userId: u.userId })));
    }
    if (dto.applyTo !== 'RECRUITERS') {
      const vendors = await this.prisma.vendorRequirement.findMany({
        where: { requirementId },
        select: { vendorId: true },
        take: MAX_BULK_PARTIES,
      });
      parties.push(...vendors.map((v) => ({ vendorId: v.vendorId })));
    }
    if (parties.length === 0) throw new BadRequestException(NOBODY_TO_SET);
    for (const party of parties)
      await this.set(caller, requirementId, party, dto);
    return { updated: parties.length };
  }

  private async set(
    caller: Caller,
    requirementId: string,
    party: Party,
    dto: SetPayoutTermDto,
  ): Promise<RequirementPayoutTermResponse> {
    this.assertManager(caller);
    const values = termValues(dto);
    const problem = payoutTermError(values);
    if (problem) throw new BadRequestException(problem);
    await this.visible(caller, requirementId, true);
    await this.assertOnRequirement(requirementId, party);
    const data = {
      kind: values.kind,
      amountPaise: values.amountPaise,
      basisPoints: values.basisPoints,
      slabs: values.slabs ?? Prisma.DbNull,
    };
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, requirementId);
      const before = await tx.requirementPayoutTerm.findFirst({
        where: { requirementId, ...party },
        select: TERM_SELECT,
      });
      // The same term again changes nothing: no write and no change row.
      if (before && sameTerm(values, before)) return toResponse(before);
      const row = before
        ? await tx.requirementPayoutTerm.update({
            where: { id: before.id },
            data: { ...data, updatedById: caller.id },
            select: TERM_SELECT,
          })
        : await tx.requirementPayoutTerm.create({
            data: {
              requirementId,
              ...party,
              ...data,
              updatedById: caller.id,
            },
            select: TERM_SELECT,
          });
      await tx.requirementPayoutTermChange.create({
        data: {
          requirementId,
          ...party,
          fromValue: before ? snapshot(before) : Prisma.DbNull,
          toValue: snapshot(row),
          changedById: caller.id,
          termId: row.id,
        },
      });
      return toResponse(row);
    });
  }

  private async clear(
    caller: Caller,
    requirementId: string,
    party: Party,
  ): Promise<void> {
    this.assertManager(caller);
    await this.visible(caller, requirementId, true);
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, requirementId);
      const term = await tx.requirementPayoutTerm.findFirst({
        where: { requirementId, ...party },
        select: { id: true },
      });
      if (!term) throw new NotFoundException('This payout term was not found.');
      await clearPayoutTermIn(tx, requirementId, party, caller.id);
    });
  }

  private assertManager(caller: Pick<Caller, 'role'>): void {
    if (!canManage(caller.role)) throw new ForbiddenException(MANAGER_ONLY);
  }

  /** The person or vendor must be on the requirement now. */
  private async assertOnRequirement(
    requirementId: string,
    party: Party,
  ): Promise<void> {
    if ('userId' in party) {
      const row = await this.prisma.requirementAssignment.findFirst({
        where: { requirementId, userId: party.userId },
        select: { id: true },
      });
      if (!row) throw new BadRequestException(NOT_ASSIGNED_USER);
      return;
    }
    const row = await this.prisma.vendorRequirement.findFirst({
      where: { requirementId, vendorId: party.vendorId },
      select: { id: true },
    });
    if (!row) throw new BadRequestException(NOT_ASSIGNED_VENDOR);
  }

  /** The requirement in the caller's scope (404 outside it); a write also needs it unarchived. */
  private async visible(
    caller: Caller,
    id: string,
    forWrite: boolean,
  ): Promise<void> {
    const found = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id },
          requirementScope(caller),
          ...(forWrite ? [{ archivedAt: null }] : []),
        ],
      },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(NOT_FOUND);
  }

  private async lock(tx: Tx, id: string): Promise<void> {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "requirements" WHERE "id" = ${id} AND "archivedAt" IS NULL FOR UPDATE`;
    if (!locked) throw new NotFoundException(NOT_FOUND);
  }
}
