import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TAX_REGIMES, type TaxRegime } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TaxPeopleQuery } from './dto/tax-people.query.js';
import type {
  TaxChangePage,
  TaxConfigResponse,
  TaxPersonPage,
  TaxPersonResponse,
  TaxRegimeResponse,
} from './dto/tax.response.js';
import type { UpdateTaxPersonDto } from './dto/update-tax-person.dto.js';
import type { UpdateTaxRegimeDto } from './dto/update-tax-regime.dto.js';
import {
  cleanRules,
  parseRules,
  taxRulesError,
  type TaxRules,
} from './tax-rules.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const CONFIG_SELECT = {
  regime: true,
  standardDeductionPaise: true,
  rebateLimitPaise: true,
  rebateMaxPaise: true,
  cessBasisPoints: true,
  slabs: {
    select: { fromPaise: true, rateBasisPoints: true },
    orderBy: { fromPaise: 'asc' },
  },
} satisfies Prisma.TaxRegimeConfigSelect;

type ConfigRow = Prisma.TaxRegimeConfigGetPayload<{
  select: typeof CONFIG_SELECT;
}>;

const PERSON_SELECT = {
  id: true,
  name: true,
  role: true,
  employeeType: true,
  taxRegime: true,
} satisfies Prisma.UserSelect;

/** Until the Owner enters a regime's rules there is none: no TDS for anyone on it. */
function unconfigured(regime: TaxRegime): TaxRegimeResponse {
  return {
    regime,
    configured: false,
    standardDeductionPaise: 0,
    rebateLimitPaise: 0,
    rebateMaxPaise: 0,
    cessBasisPoints: 0,
    slabs: [],
  };
}

function rulesOf(row: ConfigRow): TaxRules {
  return {
    standardDeductionPaise: row.standardDeductionPaise,
    rebateLimitPaise: row.rebateLimitPaise,
    rebateMaxPaise: row.rebateMaxPaise,
    cessBasisPoints: row.cessBasisPoints,
    slabs: row.slabs,
  };
}

function toRegimeResponse(row: ConfigRow): TaxRegimeResponse {
  return { regime: row.regime, configured: true, ...rulesOf(row) };
}

/**
 * The Owner's tax rules and each person's regime (T-751, D-134). Owner only (the controller's roles). Every edit that
 * changes something writes a `tax_changes` row in the same transaction. The payroll run reads the rules; a payslip copies
 * its TDS amount, so none of this touches an issued payslip.
 */
@Injectable()
export class TaxService {
  constructor(private readonly prisma: PrismaService) {}

  /** Both regimes, the new one first, whether the Owner has entered them or not. */
  async config(caller: Caller): Promise<TaxConfigResponse> {
    const rows = await this.prisma.taxRegimeConfig.findMany({
      where: inAgency(caller),
      select: CONFIG_SELECT,
    });
    return {
      regimes: TAX_REGIMES.map((regime) => {
        const row = rows.find((r) => r.regime === regime);
        return row ? toRegimeResponse(row) : unconfigured(regime);
      }),
    };
  }

  /** Replaces one regime's rules with the ones sent. An edit that changes nothing writes nothing. */
  async setConfig(
    caller: Caller,
    regime: TaxRegime,
    dto: UpdateTaxRegimeDto,
  ): Promise<TaxRegimeResponse> {
    const next = cleanRules(dto);
    const message = taxRulesError(next);
    if (message) throw new BadRequestException(message);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('tax_config'), hashtext(${caller.agencyId}))`;
      const current = await tx.taxRegimeConfig.findUnique({
        where: { agencyId_regime: { agencyId: caller.agencyId, regime } },
        select: CONFIG_SELECT,
      });
      if (
        current &&
        JSON.stringify(rulesOf(current)) === JSON.stringify(next)
      ) {
        return current;
      }
      const { slabs, ...fields } = next;
      const saved = await tx.taxRegimeConfig.upsert({
        where: { agencyId_regime: { agencyId: caller.agencyId, regime } },
        create: { regime, agencyId: caller.agencyId, ...fields },
        update: fields,
        select: { id: true },
      });
      await tx.taxSlab.deleteMany({ where: { configId: saved.id } });
      await tx.taxSlab.createMany({
        data: slabs.map((slab) => ({ configId: saved.id, ...slab })),
      });
      await tx.taxChange.create({
        data: {
          kind: 'CONFIG',
          regime,
          fromValue: current ? rulesOf(current) : undefined,
          toValue: next,
          changedById: caller.id,
        },
      });
      return tx.taxRegimeConfig.findUniqueOrThrow({
        where: { agencyId_regime: { agencyId: caller.agencyId, regime } },
        select: CONFIG_SELECT,
      });
    });
    return toRegimeResponse(row);
  }

  /** Active people with their regime, by name; `q` searches name and email. */
  async people(caller: Caller, query: TaxPeopleQuery): Promise<TaxPersonPage> {
    const where: Prisma.UserWhereInput = {
      ...inAgency(caller),
      archivedAt: null,
      ...(query.regime ? { taxRegime: query.regime } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { email: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: PERSON_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items: rows, total, page: query.page, pageSize: query.pageSize };
  }

  /** Sets a person's regime. 404 for an unknown or archived person; the same regime again writes nothing. */
  async setPersonRegime(
    caller: Caller,
    userId: string,
    dto: UpdateTaxPersonDto,
  ): Promise<TaxPersonResponse> {
    return this.prisma.$transaction(async (tx) => {
      // The row lock keeps the from/to chain of two edits at once clean. It locks only a row of the caller's agency, so
      // another agency's id from the request can neither be locked nor held up.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} AND "agencyId" = ${caller.agencyId} FOR UPDATE`;
      const current = await tx.user.findFirst({
        where: { id: userId, ...inAgency(caller), archivedAt: null },
        select: PERSON_SELECT,
      });
      if (!current) throw new NotFoundException('This person was not found.');
      if (current.taxRegime === dto.regime) return current;
      await tx.user.update({
        where: { id: userId },
        data: { taxRegime: dto.regime },
        select: { id: true },
      });
      await tx.taxChange.create({
        data: {
          kind: 'PERSON_REGIME',
          userId,
          fromValue: { regime: current.taxRegime },
          toValue: { regime: dto.regime },
          changedById: caller.id,
        },
      });
      return { ...current, taxRegime: dto.regime };
    });
  }

  /** Every rules edit and regime change, newest first. */
  async changes(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<TaxChangePage> {
    // A change belongs to the agency of the Owner who made it.
    const where = { changedBy: inAgency(caller) };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.taxChange.findMany({
        where,
        select: {
          id: true,
          kind: true,
          regime: true,
          fromValue: true,
          toValue: true,
          createdAt: true,
          changedBy: { select: { id: true, name: true } },
          user: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.taxChange.count({ where }),
    ]);
    const personRegime = (json: Prisma.JsonValue | null): TaxRegime | null =>
      json === null ? null : ((json as { regime?: TaxRegime }).regime ?? null);
    return {
      items: rows.map((row) => {
        const config = row.kind === 'CONFIG';
        return {
          id: row.id,
          kind: row.kind,
          regime: row.regime,
          user: row.user,
          fromRules:
            config && row.fromValue !== null ? parseRules(row.fromValue) : null,
          toRules: config ? parseRules(row.toValue) : null,
          fromRegime: config ? null : personRegime(row.fromValue),
          toRegime: config ? null : personRegime(row.toValue),
          changedBy: row.changedBy,
          createdAt: row.createdAt.toISOString(),
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
