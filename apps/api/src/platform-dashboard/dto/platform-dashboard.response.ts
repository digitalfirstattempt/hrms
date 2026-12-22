import {
  BILLING_INTERVALS,
  SUBSCRIPTION_STATUSES,
  type BillingInterval,
  type SubscriptionStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** Customer agencies, not counting the platform's own. */
export class DashboardAgencies {
  @ApiProperty({
    description: 'Customer agencies (the platform agency is left out).',
  })
  total: number;

  @ApiProperty({
    description:
      'Agencies by access state now, as the Subscription page shows them (T-2508). An agency with no subscription is in none of the four.',
  })
  fullAccess: number;

  @ApiProperty({ description: 'Lapsed, still with full access for now.' })
  grace: number;

  @ApiProperty({ description: 'Lapsed, read only.' })
  readOnly: number;

  @ApiProperty({
    description:
      'Suspended, by the platform or because the grace time ran out.',
  })
  suspended: number;

  @ApiProperty({ description: 'Created in the last 30 days.' })
  newLast30Days: number;

  @ApiProperty({
    description:
      'Registrations with a confirmed email that wait for a decision.',
  })
  waitingApproval: number;
}

export class DashboardStatusCount {
  @ApiProperty({ enum: SUBSCRIPTION_STATUSES })
  status: SubscriptionStatus;

  @ApiProperty()
  count: number;
}

export class DashboardHealth {
  @ApiProperty({
    type: [DashboardStatusCount],
    description: 'One entry per status, zero included.',
  })
  byStatus: DashboardStatusCount[];

  @ApiProperty({ description: 'Agencies that have no subscription row.' })
  withoutSubscription: number;

  @ApiProperty({ description: 'Trials that end within the next 7 days.' })
  trialsEndingSoon: number;

  @ApiProperty({
    description: 'Active subscriptions set to stop at the end of the period.',
  })
  cancelling: number;
}

export class DashboardPlanRow {
  @ApiProperty()
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ description: 'Agencies on a trial of this plan.' })
  trialing: number;

  @ApiProperty({ description: 'Agencies paying for this plan.' })
  active: number;

  @ApiProperty({
    description:
      'Monthly recurring revenue of the paying agencies on this plan, in paise.',
  })
  mrrPaise: number;
}

export class DashboardRevenue {
  @ApiProperty({
    description:
      'Monthly recurring revenue in paise: active monthly prices plus yearly prices divided by 12.',
  })
  mrrPaise: number;

  @ApiProperty({ description: 'Twelve times the MRR, in paise.' })
  arrPaise: number;

  @ApiProperty({ description: 'Agencies that pay.' })
  payingAgencies: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Average revenue per paying agency per month, in paise; null with no paying agency.',
  })
  arpaPaise: number | null;

  @ApiProperty({
    description:
      'Monthly price the current trials would add if all of them converted, in paise.',
  })
  trialPipelinePaise: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Money actually collected. Null until platform billing (T-825) records payments.',
  })
  collectedPaise: number | null;

  @ApiProperty({ type: [DashboardPlanRow] })
  byPlan: DashboardPlanRow[];
}

export class DashboardExpiringRow {
  @ApiProperty({ format: 'uuid' })
  agencyId: string;

  @ApiProperty({ description: 'AGY-0001.' })
  agencyCode: string;

  @ApiProperty()
  agencyName: string;

  @ApiProperty()
  planName: string;

  @ApiProperty({ enum: SUBSCRIPTION_STATUSES })
  status: SubscriptionStatus;

  @ApiProperty({ enum: BILLING_INTERVALS })
  interval: BillingInterval;

  @ApiProperty({ description: 'In paise; 0 during a trial.' })
  pricePaise: number;

  @ApiProperty({ type: String, format: 'date-time' })
  currentPeriodEnd: string;

  @ApiProperty({ description: 'Will not renew.' })
  cancelAtPeriodEnd: boolean;
}

export class DashboardExpiry {
  @ApiProperty({ description: 'Days ahead the list looks.' })
  windowDays: number;

  @ApiProperty({
    description:
      'Subscriptions that end inside the window, whatever the list shows.',
  })
  total: number;

  @ApiProperty({ description: 'Subscriptions already expired.' })
  expired: number;

  @ApiProperty({
    type: [DashboardExpiringRow],
    description: 'Soonest first, at most 20.',
  })
  items: DashboardExpiringRow[];
}

/** The platform operator's view across agencies (T-820, F-087, D-720). */
export class PlatformDashboardResponse {
  @ApiProperty({ type: String, format: 'date-time' })
  asOf: string;

  @ApiProperty({ type: DashboardAgencies })
  agencies: DashboardAgencies;

  @ApiProperty({ type: DashboardHealth })
  health: DashboardHealth;

  @ApiProperty({ type: DashboardRevenue })
  revenue: DashboardRevenue;

  @ApiProperty({ type: DashboardExpiry })
  expiry: DashboardExpiry;
}
