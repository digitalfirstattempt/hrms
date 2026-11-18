import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  siteBillingError,
  siteKeyOf,
  siteRateError,
  type SiteBillingMode,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import { indiaDay } from '../common/date-only.js';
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

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Db = Pick<
  Prisma.TransactionClient,
  'clientSiteBilling' | 'clientBillingSite'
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
} as const;

/** What a site's invoice carries, found by `siteKeyOf` (D-405, D-407). */
export interface SiteDetails extends BillingSiteResponse {
  siteKey: string;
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  async get(
    caller: Caller,
    clientId: string,
    now: Date = new Date(),
  ): Promise<SiteBillingResponse> {
    await this.assertInScope(caller, clientId, this.prisma);
    const [row, sites] = await Promise.all([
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
      }),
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
      sites: sites.map(({ siteKey: _key, ...rest }) => rest),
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

      const [row, current] = await Promise.all([
        tx.clientSiteBilling.findUnique({
          where: { clientId },
          select: { mode: true },
        }),
        tx.clientBillingSite.findMany({
          where: { clientId },
          select: SITE_SELECT,
        }),
      ]);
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
        const address = site.address ?? null;
        const taxTreatment = site.taxTreatment ?? 'STANDARD';
        const ratePaise = site.ratePaise ?? null;
        const rateBasisPoints = site.rateBasisPoints ?? null;
        if (
          old &&
          old.site === site.site &&
          old.costCentre === costCentre &&
          old.gstin === gstin &&
          old.address === address &&
          old.taxTreatment === taxTreatment &&
          old.ratePaise === ratePaise &&
          old.rateBasisPoints === rateBasisPoints
        ) {
          continue;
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
            changedById: caller.id,
          },
        });
      }
      for (const old of current) {
        if (next.has(old.siteKey)) continue;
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
    });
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
          createdAt: true,
          changedBy: WHO,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientSiteBillingChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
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
