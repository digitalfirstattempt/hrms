import {
  BILLING_INTERVALS,
  SUBSCRIPTION_CHANGE_ACTIONS,
  SUBSCRIPTION_STATUSES,
  type BillingInterval,
  type Page,
  type SubscriptionChangeAction,
  type SubscriptionStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A plan of the catalogue (T-823, F-090, D-680). Amounts are integer paise per billing interval. */
export class SubscriptionPlanResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'GROWTH' })
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ description: 'Price for one month, in paise.' })
  monthlyPaise: number;

  @ApiProperty({ description: 'Price for one year, in paise.' })
  yearlyPaise: number;

  /** Higher is a bigger plan: a move to a higher one is an upgrade. */
  @ApiProperty()
  sortOrder: number;
}

export class SubscriptionPlanList {
  @ApiProperty({ type: [SubscriptionPlanResponse] })
  items: SubscriptionPlanResponse[];
}

/** A plan change that waits for the next renewal. */
export class PendingPlanChange {
  @ApiProperty({ type: SubscriptionPlanResponse })
  plan: SubscriptionPlanResponse;

  @ApiProperty({ enum: BILLING_INTERVALS })
  interval: BillingInterval;
}

/**
 * The agency's subscription (T-823, F-090, D-680). The seam for later tasks: `status` and `currentPeriodEnd` say whether
 * and until when the agency has access (limits T-824, suspension T-826), `plan.code` which limits apply, `pricePaise`
 * what the period costs (platform invoices T-825).
 */
export class SubscriptionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: SUBSCRIPTION_STATUSES })
  status: SubscriptionStatus;

  @ApiProperty({ type: SubscriptionPlanResponse })
  plan: SubscriptionPlanResponse;

  @ApiProperty({ enum: BILLING_INTERVALS })
  interval: BillingInterval;

  /** What the current period costs, in paise. 0 during the trial. */
  @ApiProperty()
  pricePaise: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  trialEndsAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  currentPeriodStart: string;

  /** Access runs up to here: the trial end while on trial. */
  @ApiProperty({ type: String, format: 'date-time' })
  currentPeriodEnd: string;

  /** Cancelled, but still running until `currentPeriodEnd`. */
  @ApiProperty()
  cancelAtPeriodEnd: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt: string | null;

  @ApiProperty({ type: PendingPlanChange, nullable: true })
  pendingChange: PendingPlanChange | null;

  /** What the next renewal charges, in paise; null when the subscription does not renew. */
  @ApiProperty({ type: Number, nullable: true })
  nextRenewalPaise: number | null;

  /** Whether "Renew now" works at this moment: an active plan that renews, in the last days of its period. */
  @ApiProperty()
  canRenew: boolean;
}

export class SubscriptionChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: SUBSCRIPTION_CHANGE_ACTIONS })
  action: SubscriptionChangeAction;

  /** A short sentence such as "Starter, monthly → Growth, yearly". Empty when there is nothing to add. */
  @ApiProperty()
  detail: string;

  /** Who did it; null when the system did (renewal, trial ending). */
  @ApiProperty({ type: String, nullable: true })
  changedByName: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class SubscriptionChangePage implements Page<SubscriptionChangeResponse> {
  @ApiProperty({ type: [SubscriptionChangeResponse] })
  items: SubscriptionChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
