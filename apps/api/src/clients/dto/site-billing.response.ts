import {
  SITE_BILLING_ACTIONS,
  SITE_BILLING_MODES,
  SITE_TAX_TREATMENTS,
  type Page,
  type SiteBillingAction,
  type SiteBillingMode,
  type SiteTaxTreatment,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** A rate a site had before its current one (T-2111, D-2381). */
export class EarlierSiteRateResponse {
  /** The month it applied from, YYYY-MM; null = from the start. */
  @ApiProperty({ type: String, nullable: true, example: '2026-08' })
  fromMonth: string | null;

  /** Fee per head in paise; both null = the contract price then. */
  @ApiProperty({ type: 'integer', nullable: true })
  ratePaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  rateBasisPoints: number | null;
}

export class BillingSiteResponse {
  @ApiProperty()
  site: string;

  @ApiProperty({ type: String, nullable: true })
  costCentre: string | null;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  address: string | null;

  @ApiProperty({ enum: SITE_TAX_TREATMENTS })
  taxTreatment: SiteTaxTreatment;

  /** The site's own fee per head in paise, overriding the contract price on staffing invoices (T-2074); null = the contract's. */
  @ApiProperty({ type: 'integer', nullable: true })
  ratePaise: number | null;

  /** The site's own markup or margin in basis points (T-2074); null = the contract's. */
  @ApiProperty({ type: 'integer', nullable: true })
  rateBasisPoints: number | null;

  /** The month the rate above applies from, YYYY-MM (T-2111, D-2381); null = every month. */
  @ApiProperty({ type: String, nullable: true, example: '2026-10' })
  rateFrom: string | null;

  /** The rates before `rateFrom`, oldest first; months before the first take the contract price. */
  @ApiProperty({ type: [EarlierSiteRateResponse] })
  earlierRates: EarlierSiteRateResponse[];
}

/** How a client's payroll staffing month is invoiced and what each site's invoice carries (T-910, D-405). */
export class SiteBillingResponse {
  @ApiProperty({ enum: SITE_BILLING_MODES })
  mode: SiteBillingMode;

  @ApiProperty({ type: [BillingSiteResponse] })
  sites: BillingSiteResponse[];

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;

  @ApiProperty({ type: ClientManager, nullable: true })
  updatedBy: ClientManager | null;

  /** Set when the saved mode cannot apply under the fee model in force today. */
  @ApiProperty({ type: String, nullable: true })
  warning: string | null;
}

export class SiteBillingChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: SITE_BILLING_ACTIONS })
  action: SiteBillingAction;

  @ApiProperty({ enum: SITE_BILLING_MODES, nullable: true })
  fromMode: SiteBillingMode | null;

  @ApiProperty({ enum: SITE_BILLING_MODES, nullable: true })
  toMode: SiteBillingMode | null;

  @ApiProperty({ type: String, nullable: true })
  site: string | null;

  @ApiProperty({ type: String, nullable: true })
  fromCostCentre: string | null;

  @ApiProperty({ type: String, nullable: true })
  toCostCentre: string | null;

  @ApiProperty({ type: String, nullable: true })
  fromGstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  toGstin: string | null;

  @ApiProperty({ enum: SITE_TAX_TREATMENTS, nullable: true })
  fromTaxTreatment: SiteTaxTreatment | null;

  @ApiProperty({ enum: SITE_TAX_TREATMENTS, nullable: true })
  toTaxTreatment: SiteTaxTreatment | null;

  @ApiProperty({ type: 'integer', nullable: true })
  fromRatePaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  toRatePaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  fromRateBasisPoints: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  toRateBasisPoints: number | null;

  /** The month the site's rate applied from before and after, YYYY-MM (T-2111, D-2381). */
  @ApiProperty({ type: String, nullable: true })
  fromRateFrom: string | null;

  @ApiProperty({ type: String, nullable: true })
  toRateFrom: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;
}

export class SiteBillingChangePage implements Page<SiteBillingChangeResponse> {
  @ApiProperty({ type: [SiteBillingChangeResponse] })
  items: SiteBillingChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
