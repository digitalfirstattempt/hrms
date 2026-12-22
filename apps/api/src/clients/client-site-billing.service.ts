import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  MAX_BILLING_SITES,
  gstinProblem,
  siteBillingError,
  siteKeyOf,
  siteRateError,
  type SiteBillingMode,
  type SiteRate,
  type SiteTaxTreatment,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import {
  fromDbDate,
  indiaDay,
  monthLabel,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SetSiteBillingDto } from './dto/site-billing.dto.js';
import type {
  BillingSiteResponse,
  SiteBillingChangePage,
  SiteBillingResponse,
} from './dto/site-billing.response.js';
import { FeeRevisionsService } from './fee-revisions.service.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';
import { siteRateInMonth, type EarlierSiteRate } from './site-rates.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Db = Pick<
  Prisma.TransactionClient,
  'clientSiteBilling' | 'clientBillingSite' | 'clientSiteRate'
>;

const WHO = { select: { id: true, name: true } } as const;
const SITE_SELECT = {
  site: true,
  siteKey: true,
  costCentre: true,
  gstin: true,
  address: true,
  taxTreatment: true,
  ratePaise: true,
  rateBasisPoints: true,
  rateFrom: true,
} as const;

const EARLIER_SELECT = {
  siteKey: true,
  fromMonth: true,
  ratePaise: true,
  rateBasisPoints: true,
} as const;

/** Most earlier-rate rows read for one client: a rate change per site per month for years (T-2111). */
export const MAX_EARLIER_RATES = MAX_BILLING_SITES * 120;

/** What a site's invoice carries, found by `siteKeyOf` (D-405, D-407). */
export interface SiteDetails {
  site: string;
  siteKey: string;
  costCentre: string | null;
  gstin: string | null;
  address: string | null;
  taxTreatment: SiteTaxTreatment;
  ratePaise: number | null;
  rateBasisPoints: number | null;
  /** The first day of the month the rate applies from (T-2111); null = every month. */
  rateFrom: Date | null;
}

type EarlierRow = {
  siteKey: string;
  fromMonth: Date | null;
  ratePaise: number | null;
  rateBasisPoints: number | null;
};

/** `YYYY-MM-01` as stored → `YYYY-MM` as sent. */
const monthOf = (d: Date | null) => fromDbDate(d)?.slice(0, 7) ?? null;

const earlierOf = (rows: EarlierRow[], key: string): EarlierSiteRate[] =>
  rows
    .filter((r) => r.siteKey === key)
    .map((r) => ({
      fromMonth: fromDbDate(r.fromMonth),
      ratePaise: r.ratePaise,
      rateBasisPoints: r.rateBasisPoints,
    }))
    .sort((a, b) => {
      const x = a.fromMonth ?? '';
      const y = b.fromMonth ?? '';
      return x < y ? -1 : x > y ? 1 : 0;
    });

/**
 * The full GSTIN rule (state code and check character, D-22441) for a site GSTIN that is new or changed; null when it
 * passes, is cleared or equals the stored one. The whole site list is re-sent on every save, so a GSTIN stored under
 * the older shape-only rule keeps saving until someone changes it (T-2441).
 */
export function siteGstinError(
  site: string,
  gstin: string | null,
  stored: string | null,
): string | null {
  if (gstin === null || gstin === stored) return null;
  const problem = gstinProblem(gstin);
  return problem && `${site}: ${problem}`;
}

function toSiteResponse(
  s: SiteDetails,
  earlier: EarlierRow[],
): BillingSiteResponse {
  const { siteKey, rateFrom, ...rest } = s;
  return {
    ...rest,
    rateFrom: monthOf(rateFrom),
    earlierRates: earlierOf(earlier, siteKey).map((e) => ({
      ...e,
      fromMonth: e.fromMonth?.slice(0, 7) ?? null,
    })),
  };
}

/**
 * How a client's payroll staffing month is invoiced, and the cost centre, GSTIN and address of each site's invoice
 * (T-910, F-177, D-405 to D-407). Reads follow `clientScope` (Owner, Manager's own clients, Accounts); every write is
 * Owner only, runs under `lockClient` and writes one `client_site_billing_changes` row per change in the same
 * transaction. It prices nothing: `StaffingInvoicesService` reads `modeOf` and `detailsFor` and copies what it uses
 * onto the invoice, so a later edit never changes a raised one.
 */
@Injectable()
export class ClientSiteBillingService {
  private readonly logger = new Logger(ClientSiteBillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  /** The client's earlier site rates, capped; over the cap is logged and refused rather than priced on a partial history. */
  private async earlierRates(clientId: string, db: Db): Promise<EarlierRow[]> {
    const rows = await db.clientSiteRate.findMany({
      where: { clientId },
      select: EARLIER_SELECT,
      orderBy: [{ siteKey: 'asc' }, { fromMonth: 'asc' }],
      take: MAX_EARLIER_RATES + 1,
    });
    if (rows.length > MAX_EARLIER_RATES) {
      this.logger.warn(
        `Client ${clientId} has more than ${MAX_EARLIER_RATES} earlier site rates; refusing to read them.`,
      );
      throw new UnprocessableEntityException(
        'This client has too many earlier site rates to show. Contact support.',
      );
    }
    return rows;
  }

  async get(
    caller: Caller,
    clientId: string,
    now: Date = new Date(),
  ): Promise<SiteBillingResponse> {
    await this.assertInScope(caller, clientId, this.prisma);
    const [row, sites, earlier] = await Promise.all([
      this.prisma.clientSiteBilling.findUnique({
        where: { clientId },
        select: {
          mode: true,
          updatedAt: true,
          updatedBy: WHO,
        },
      }),
      this.prisma.clientBillingSite.findMany({
        where: { clientId },
        select: SITE_SELECT,
        orderBy: [{ siteKey: 'asc' }],
        take: MAX_BILLING_SITES,
      }),
      this.earlierRates(clientId, this.prisma),
    ]);
    const mode: SiteBillingMode = row?.mode ?? 'CONSOLIDATED';
    // The fee model may have changed after PER_SITE was saved (to a retainer); say so rather than hide it (D-406).
    const terms = await this.revisions.inForce(clientId, indiaDay(now));
    const model = terms?.terms.model ?? null;
    // A site rate saved under another fee model is not used (the contract price is); say so (T-2074, D-2231).
    const rateWarning =
      sites
        .map((s) => (model === null ? null : siteRateError(model, s.site, s)))
        .find((e) => e !== null) ?? null;
    return {
      mode,
      sites: sites.map((s) => toSiteResponse(s, earlier)),
      updatedAt: row?.updatedAt.toISOString() ?? null,
      updatedBy: row?.updatedBy ?? null,
      warning: terms
        ? (siteBillingError(model, mode) ??
          (rateWarning &&
            `${rateWarning} Until it is changed the site is billed at the contract price.`))
        : null,
    };
  }

  async set(
    caller: Caller,
    clientId: string,
    dto: SetSiteBillingDto,
    now: Date = new Date(),
  ): Promise<SiteBillingResponse> {
    const next = new Map<string, SetSiteBillingDto['sites'][number]>();
    for (const site of dto.sites) {
      const key = siteKeyOf(site.site);
      if (next.has(key)) {
        throw new BadRequestException(
          `${site.site} is listed twice. A site is the same site whatever its capitals or spaces.`,
        );
      }
      next.set(key, site);
    }
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.assertInScope(caller, clientId, tx);
      const terms = await this.revisions.inForce(clientId, indiaDay(now), tx);
      const error = siteBillingError(terms?.terms.model ?? null, dto.mode);
      if (error) throw new BadRequestException(error);
      // A site's own rate must be the kind the fee model in force reads (T-2074, D-2231).
      for (const site of dto.sites) {
        const rateError = siteRateError(terms?.terms.model ?? null, site.site, {
          ratePaise: site.ratePaise ?? null,
          rateBasisPoints: site.rateBasisPoints ?? null,
        });
        if (rateError) throw new BadRequestException(rateError);
      }
      if (
        dto.mode === 'CONSOLIDATED' &&
        dto.sites.some((s) => (s.taxTreatment ?? 'STANDARD') !== 'STANDARD')
      ) {
        throw new BadRequestException(
          'Tax treatments apply to per-site invoices. Set billing to one invoice per site, or leave every site taxable at the standard rate.',
        );
      }

      const row = await tx.clientSiteBilling.findUnique({
        where: { clientId },
        select: { mode: true },
      });
      const current = await tx.clientBillingSite.findMany({
        where: { clientId },
        select: SITE_SELECT,
        take: MAX_BILLING_SITES,
      });
      const earlierRows = await this.earlierRates(clientId, tx);
      const was: SiteBillingMode = row?.mode ?? 'CONSOLIDATED';
      if (was !== dto.mode) {
        await tx.clientSiteBilling.upsert({
          where: { clientId },
          create: { clientId, mode: dto.mode, updatedById: caller.id },
          update: { mode: dto.mode, updatedById: caller.id },
        });
        await tx.clientSiteBillingChange.create({
          data: {
            clientId,
            action: 'MODE_SET',
            fromMode: was,
            toMode: dto.mode,
            changedById: caller.id,
          },
        });
      }
      const byKey = new Map(current.map((s) => [s.siteKey, s]));
      for (const [key, site] of next) {
        const old = byKey.get(key);
        const costCentre = site.costCentre ?? null;
        const gstin = site.gstin ?? null;
        const gstinError = siteGstinError(site.site, gstin, old?.gstin ?? null);
        if (gstinError) throw new BadRequestException(gstinError);
        const address = site.address ?? null;
        const taxTreatment = site.taxTreatment ?? 'STANDARD';
        const ratePaise = site.ratePaise ?? null;
        const rateBasisPoints = site.rateBasisPoints ?? null;
        // A dated rate change keeps the old rate for the months before it (T-2111, D-2381).
        const oldFrom = fromDbDate(old?.rateFrom ?? null);
        const asked = site.rateFrom ? `${site.rateFrom}-01` : undefined;
        const earlier = earlierOf(earlierRows, key);
        const last = earlier.at(-1);
        if (asked !== undefined && last?.fromMonth && asked <= last.fromMonth) {
          throw new BadRequestException(
            `${site.site}: an earlier rate began in ${monthLabel(last.fromMonth.slice(0, 7))}, so the rate must start in a later month.`,
          );
        }
        const rateFrom = asked ?? oldFrom;
        const rateChanged =
          !old ||
          old.ratePaise !== ratePaise ||
          old.rateBasisPoints !== rateBasisPoints;
        if (
          old &&
          old.site === site.site &&
          old.costCentre === costCentre &&
          old.gstin === gstin &&
          old.address === address &&
          old.taxTreatment === taxTreatment &&
          !rateChanged &&
          oldFrom === rateFrom
        ) {
          continue;
        }
        // The start alone moving later keeps the old rate too (T-2144), or the months between fall to the contract price.
        if (
          old &&
          (old.ratePaise !== null ||
            old.rateBasisPoints !== null ||
            (rateChanged && oldFrom !== null)) &&
          asked !== undefined &&
          (oldFrom === null || asked > oldFrom)
        ) {
          await tx.clientSiteRate.create({
            data: {
              clientId,
              siteKey: key,
              fromMonth: old.rateFrom,
              ratePaise: old.ratePaise,
              rateBasisPoints: old.rateBasisPoints,
              createdById: caller.id,
            },
          });
        }
        await tx.clientBillingSite.upsert({
          where: { clientId_siteKey: { clientId, siteKey: key } },
          create: {
            clientId,
            siteKey: key,
            site: site.site,
            costCentre,
            gstin,
            address,
            taxTreatment,
            ratePaise,
            rateBasisPoints,
            rateFrom: toDbDate(rateFrom),
            updatedById: caller.id,
          },
          update: {
            site: site.site,
            costCentre,
            gstin,
            address,
            taxTreatment,
            ratePaise,
            rateBasisPoints,
            rateFrom: toDbDate(rateFrom),
            updatedById: caller.id,
          },
        });
        await tx.clientSiteBillingChange.create({
          data: {
            clientId,
            action: 'SITE_SET',
            site: site.site,
            fromCostCentre: old?.costCentre ?? null,
            toCostCentre: costCentre,
            fromGstin: old?.gstin ?? null,
            toGstin: gstin,
            fromTaxTreatment: old?.taxTreatment ?? null,
            toTaxTreatment: taxTreatment,
            fromRatePaise: old?.ratePaise ?? null,
            toRatePaise: ratePaise,
            fromRateBasisPoints: old?.rateBasisPoints ?? null,
            toRateBasisPoints: rateBasisPoints,
            fromRateFrom: old?.rateFrom ?? null,
            toRateFrom: toDbDate(rateFrom),
            changedById: caller.id,
          },
        });
      }
      for (const old of current) {
        if (next.has(old.siteKey)) continue;
        // A removed site's earlier rates go with it (T-2111, D-2381); the change row keeps what it had.
        await tx.clientSiteRate.deleteMany({
          where: { clientId, siteKey: old.siteKey },
        });
        await tx.clientBillingSite.delete({
          where: {
            clientId_siteKey: { clientId, siteKey: old.siteKey },
          },
        });
        await tx.clientSiteBillingChange.create({
          data: {
            clientId,
            action: 'SITE_REMOVED',
            site: old.site,
            fromCostCentre: old.costCentre,
            fromGstin: old.gstin,
            fromTaxTreatment: old.taxTreatment,
            fromRatePaise: old.ratePaise,
            fromRateBasisPoints: old.rateBasisPoints,
            fromRateFrom: old.rateFrom,
            changedById: caller.id,
          },
        });
      }
    });
    return this.get(caller, clientId, now);
  }

  /** The client's mode, unscoped: the caller applies its own scope first. No row = one invoice for every site. */
  async modeOf(
    clientId: string,
    db: Db = this.prisma,
  ): Promise<SiteBillingMode> {
    const row = await db.clientSiteBilling.findUnique({
      where: { clientId },
      select: { mode: true },
    });
    return row?.mode ?? 'CONSOLIDATED';
  }

  /** The details saved for one site (found by key), unscoped; null when none were saved. */
  async detailsFor(
    clientId: string,
    siteKey: string,
    db: Db = this.prisma,
  ): Promise<SiteDetails | null> {
    return db.clientBillingSite.findUnique({
      where: { clientId_siteKey: { clientId, siteKey } },
      select: SITE_SELECT,
    });
  }

  /** Every site's saved details, unscoped, for the invoice screen's site list. */
  async allDetails(
    clientId: string,
    db: Db = this.prisma,
  ): Promise<SiteDetails[]> {
    return db.clientBillingSite.findMany({
      where: { clientId },
      select: SITE_SELECT,
      take: MAX_BILLING_SITES,
    });
  }

  /**
   * Each site's own rate for `month` (`YYYY-MM`), by site key, unscoped (T-2111, D-2381): the current rate from its
   * month, else the earlier rate in force then (`siteRateInMonth`). Sites at the contract price that month are left
   * out. The staffing invoice and the client's staffing quote both read it.
   */
  async ratesForMonth(
    clientId: string,
    month: string,
    db: Db = this.prisma,
  ): Promise<Map<string, SiteRate>> {
    const sites = await db.clientBillingSite.findMany({
      where: { clientId },
      select: {
        siteKey: true,
        ratePaise: true,
        rateBasisPoints: true,
        rateFrom: true,
      },
      take: MAX_BILLING_SITES,
    });
    const earlier = await this.earlierRates(clientId, db);
    const out = new Map<string, SiteRate>();
    for (const s of sites) {
      const rate = siteRateInMonth(
        { ...s, rateFrom: fromDbDate(s.rateFrom) },
        earlierOf(earlier, s.siteKey),
        `${month}-01`,
      );
      if (rate) out.set(s.siteKey, rate);
    }
    return out;
  }

  async changes(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<SiteBillingChangePage> {
    await this.assertInScope(caller, clientId, this.prisma);
    const where: Prisma.ClientSiteBillingChangeWhereInput = { clientId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientSiteBillingChange.findMany({
        where,
        select: {
          id: true,
          action: true,
          fromMode: true,
          toMode: true,
          site: true,
          fromCostCentre: true,
          toCostCentre: true,
          fromGstin: true,
          toGstin: true,
          fromTaxTreatment: true,
          toTaxTreatment: true,
          fromRatePaise: true,
          toRatePaise: true,
          fromRateBasisPoints: true,
          toRateBasisPoints: true,
          fromRateFrom: true,
          toRateFrom: true,
          createdAt: true,
          changedBy: WHO,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientSiteBillingChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...r,
        fromRateFrom: monthOf(r.fromRateFrom),
        toRateFrom: monthOf(r.toRateFrom),
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private async assertInScope(
    caller: Caller,
    clientId: string,
    db: Pick<Prisma.TransactionClient, 'client'>,
  ): Promise<void> {
    const row = await db.client.findFirst({
      where: { AND: [{ id: clientId }, clientScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }
}
