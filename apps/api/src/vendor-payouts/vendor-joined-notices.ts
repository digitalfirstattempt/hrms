import type { Prisma } from '../generated/prisma/client.js';
import {
  createVendorNotifications,
  type VendorNotificationDb,
} from '../common/create-vendor-notifications.js';
import { sentenceDay } from '../common/date-only.js';
import {
  vendorSharedJobs,
  type VendorSharedJobsDb,
} from '../common/vendor-shared-jobs.js';
import { formatRupees } from '../payments/rupees.js';

/** The kind of the vendor's joined and payout-priced notices (T-2341, D-22341). */
export const VENDOR_JOINED_KIND = 'VENDOR_CANDIDATE_JOINED' as const;

/** One joined notice per joining: a move out of Joined and back, or a payout raised again, does not tell the vendor twice. */
export function vendorJoinedKey(joiningId: string): string {
  return `vendor-joined:${joiningId}`;
}

/** The second notice of a percent-of-revenue payout, once the invoice prices it: one per payout row. */
export function vendorPayoutPricedKey(payoutId: string): string {
  return `vendor-payout-priced:${payoutId}`;
}

/** The raised payout as a notice words it. `waitsForClient`: nothing is due before the client pays (T-2507, `addPayout`). */
type NoticePayout = {
  amountPaise: number;
  dueDay: string;
  waitsForClient: boolean;
};

/** What a vendor's joined notice says: its own candidate and job, never the client, a fee or a staff note (D-041). */
export type VendorJoinedFacts = {
  candidateName: string;
  /** The job's title when the job is shared with the vendor (D-22200), else null. */
  jobTitle: string | null;
  /** `YYYY-MM-DD`. */
  joiningDay: string;
  /** The vendor's payout row, or null while a percent-of-revenue term waits for the invoice or the vendor has no terms. */
  payout: NoticePayout | null;
  /** With no payout: true when the vendor has no payout terms at all (T-2341a), so no invoice will price it. */
  noTerms?: boolean;
};

function joinedPart(facts: VendorJoinedFacts): string {
  const job = facts.jobTitle === null ? '' : ` for ${facts.jobTitle}`;
  return `${facts.candidateName} joined${job} on ${sentenceDay(facts.joiningDay)}.`;
}

function payoutPart(payout: NoticePayout): string {
  const due = payout.waitsForClient
    ? `due once the client pays and not before ${sentenceDay(payout.dueDay)}`
    : `due on ${sentenceDay(payout.dueDay)}`;
  return `Your payout is ${formatRupees(payout.amountPaise)}, ${due}.`;
}

/**
 * The joined notice: the payout's amount and due day; with no payout, that the amount is confirmed once the client is
 * invoiced, or for a vendor with no payout terms (T-2341a) that the agency will confirm it (no amount, no due day).
 */
export function vendorJoinedMessage(facts: VendorJoinedFacts): string {
  const payout =
    facts.payout !== null
      ? payoutPart(facts.payout)
      : facts.noTerms
        ? 'The agency will confirm your payout for this joining.'
        : 'Your payout for this joining is confirmed once the client is invoiced.';
  return `${joinedPart(facts)} ${payout}`;
}

/** The second notice of a percent-of-revenue payout: the amount the invoice priced. */
export function vendorPayoutPricedMessage(
  facts: VendorJoinedFacts & {
    payout: NoticePayout;
  },
): string {
  const job = facts.jobTitle === null ? '' : ` (${facts.jobTitle})`;
  return `The payout for ${facts.candidateName}${job}, who joined on ${sentenceDay(facts.joiningDay)}, is now priced. ${payoutPart(facts.payout)}`;
}

export type VendorJoinedDb = VendorNotificationDb & VendorSharedJobsDb;

/**
 * Tells the vendor that its candidate joined and what it is paid (T-2341, D-22341), in the transaction that raised the
 * payout (`raiseForJoining`), through `createVendorNotifications` (its agency's rule decides in-app and the email to the
 * main login; `NotificationEmailRunner` sends after commit). `priced` marks the invoice raise of a percent-of-revenue
 * term: the notice is the second one, keyed on the payout. Otherwise it is the joined notice keyed on the joining, with
 * the amount when a payout row exists and the "confirmed once invoiced" wording when it does not; `noTerms` (a vendor
 * with no payout terms, every link-registered vendor, T-2341a) says the agency will confirm the payout instead, under the
 * same joined key, so a payout raised later once terms are added writes no second notice. The job's title only
 * when the job is shared with the vendor (`vendorSharedJobs`, D-22200). Returns notices written.
 */
export async function notifyVendorJoined(
  db: VendorJoinedDb,
  joined: {
    vendorId: string;
    joiningId: string;
    candidateName: string;
    joiningDay: string;
    requirement: { id: string; title: string; publishedToVendors: boolean };
    payout: (NoticePayout & { id: string }) | null;
    priced?: boolean;
    noTerms?: boolean;
  },
): Promise<number> {
  const shared = await vendorSharedJobs(db, [
    {
      candidate: { vendorId: joined.vendorId },
      requirement: joined.requirement,
    },
  ]);
  const facts: VendorJoinedFacts = {
    candidateName: joined.candidateName,
    jobTitle: shared.has(`${joined.vendorId}:${joined.requirement.id}`)
      ? joined.requirement.title
      : null,
    joiningDay: joined.joiningDay,
    payout: joined.payout,
    noTerms: joined.noTerms,
  };
  const payout = joined.payout;
  const notice =
    joined.priced && payout
      ? {
          documentKey: vendorPayoutPricedKey(payout.id),
          message: vendorPayoutPricedMessage({ ...facts, payout }),
        }
      : {
          documentKey: vendorJoinedKey(joined.joiningId),
          message: vendorJoinedMessage(facts),
        };
  return createVendorNotifications(db, [
    { vendorId: joined.vendorId, kind: VENDOR_JOINED_KIND, ...notice },
  ]);
}

/**
 * A change to a vendor payout the vendor must hear of (the payout audit): its amount went up by a closure-slab top-up
 * (`SLAB_TIER`) or moved with its joining into another month (`SLAB_MONTH`), it was repriced on a new invoice line
 * (`REPRICED`; the vendor hears only its own amount, never the fee), the drop hold started (`HELD`; `HELD_SEAT`
 * when the one who left had replaced this candidate, T-2546) or ended
 * (`RELEASED`), or it replaces a candidate whose payout keeps part of the seat's amount (`SEAT_SHARE`,
 * T-2545) or gets part of it back because that candidate keeps less now (`SEAT_REST`, T-2546, T-2545b), or what a drop took is given back as the candidate returned (`BACK_AT_JOINED`), or its replacement was already paid part (`SEAT_PAID`) or all (`CANCELLED_SEAT_PAID`) of it, or linking a replacement cancelled it because the seat's original payout stands (`CANCELLED_REPLACEMENT`,
 * the correction of the joined notice's amount), or its joining moved into a month below the slab's first tier
 * (`CANCELLED_SLAB`), or a payment the vendor was told of was reversed (`PAYMENT_REVERSED`, T-2508; `cancelled` when the
 * payout went with it). `eventId` is the payout event the change wrote: one notice per event.
 */
export type VendorPayoutChange =
  | {
      kind:
        | 'SLAB_TIER'
        | 'SLAB_MONTH'
        | 'REPRICED'
        | 'SEAT_SHARE'
        | 'SEAT_PAID'
        | 'SEAT_REST'
        | 'BACK_AT_JOINED';
      eventId: string;
      fromPaise: number;
      toPaise: number;
    }
  | {
      kind: 'PAYMENT_REVERSED';
      eventId: string;
      amountPaise: number;
      cancelled: boolean;
    }
  | {
      kind:
        | 'HELD'
        | 'HELD_SEAT'
        | 'RELEASED'
        | 'CANCELLED_REPLACEMENT'
        | 'CANCELLED_SEAT_PAID'
        | 'CANCELLED_SLAB';
      eventId: string;
    };

/** One notice per payout event: a change written twice (a retried top-up, a hold after a release) tells again only on a new event. */
export function vendorPayoutChangeKey(change: VendorPayoutChange): string {
  return `vendor-payout-${change.kind.toLowerCase().replace(/_/g, '-')}:${change.eventId}`;
}

/** What a payout change notice says: the vendor's own candidate, job (when shared) and amounts; never a client, fee, staff or note. */
export function vendorPayoutChangeMessage(
  facts: { candidateName: string; jobTitle: string | null },
  change: VendorPayoutChange,
): string {
  const job = facts.jobTitle === null ? '' : ` (${facts.jobTitle})`;
  const payout = `The payout for ${facts.candidateName}${job}`;
  switch (change.kind) {
    case 'SLAB_TIER':
      return `${payout} went up from ${formatRupees(change.fromPaise)} to ${formatRupees(change.toPaise)}: this month's joinings on the job reached a higher slab tier.`;
    case 'SLAB_MONTH':
      return `${payout} is now ${formatRupees(change.toPaise)} (was ${formatRupees(change.fromPaise)}): the joining date moved to another month, so it is paid at that month's slab tier.`;
    case 'REPRICED':
      return `${payout} is now ${formatRupees(change.toPaise)} (was ${formatRupees(change.fromPaise)}).`;
    case 'SEAT_SHARE':
      return `${payout} is now ${formatRupees(change.toPaise)} (was ${formatRupees(change.fromPaise)}): it replaces an earlier candidate whose payout keeps the rest, so the position is paid one full amount.`;
    case 'SEAT_PAID':
      return `${payout} is now ${formatRupees(change.toPaise)} (was ${formatRupees(change.fromPaise)}): a replacement for this position was already paid the rest, so the position is paid one full amount.`;
    case 'SEAT_REST':
      return `${payout} is now ${formatRupees(change.toPaise)} (was ${formatRupees(change.fromPaise)}): the earlier candidate of this position keeps less, so the position is paid one full amount.`;
    case 'BACK_AT_JOINED':
      return `${payout} is now ${formatRupees(change.toPaise)} (was ${formatRupees(change.fromPaise)}): the candidate for this position is back, so what was taken back for the earlier drop is paid again.`;
    case 'CANCELLED_SEAT_PAID':
      return `${payout} is cancelled: a replacement for this position was already paid, so nothing is left to pay for this joining.`;
    case 'PAYMENT_REVERSED':
      return `The payment of ${formatRupees(change.amountPaise)} for ${facts.candidateName}${job} was reversed, so it no longer counts as paid. ${
        change.cancelled
          ? 'The payout is cancelled because the candidate is no longer joined.'
          : 'The amount is owed to you again.'
      }`;
    case 'HELD':
      return `${payout} is on hold: the candidate left within the replacement period. It is released once a replacement joins or the agency settles it.`;
    case 'HELD_SEAT':
      return `${payout} is on hold: the replacement for this position left within the replacement period. It is released once another replacement joins or the agency settles it.`;
    case 'RELEASED':
      return `The hold on the payout for ${facts.candidateName}${job} is lifted.`;
    case 'CANCELLED_SLAB':
      return `${payout} is cancelled: the joining date moved to a month whose joinings on the job do not reach the first slab tier, so no payout is owed.`;
    case 'CANCELLED_REPLACEMENT':
      return `${facts.candidateName}${job} replaces an earlier candidate whose payout stands, so this joining has no payout of its own. The payout amount we sent when ${facts.candidateName} joined no longer applies.`;
  }
}

export type VendorPayoutChangeDb = VendorJoinedDb &
  Pick<Prisma.TransactionClient, 'vendorPayout'>;

/**
 * Tells the vendor of a change to one of its payouts (`VendorPayoutChange`), in the transaction that made the change,
 * through `createVendorNotifications` under the joined-and-payout kind (`VENDOR_JOINED_KIND`), keyed on the change's
 * event (`vendorPayoutChangeKey`). The job's title only when the job is shared with the vendor (D-22200). Returns notices
 * written (0 for a payout that is gone).
 */
export async function notifyVendorPayoutChange(
  db: VendorPayoutChangeDb,
  payoutId: string,
  change: VendorPayoutChange,
): Promise<number> {
  const payout = await db.vendorPayout.findUnique({
    where: { id: payoutId },
    select: {
      vendorId: true,
      joining: {
        select: {
          submission: {
            select: {
              candidate: { select: { name: true } },
              requirement: {
                select: { id: true, title: true, publishedToVendors: true },
              },
            },
          },
        },
      },
    },
  });
  if (!payout) return 0;
  const { candidate, requirement } = payout.joining.submission;
  const shared = await vendorSharedJobs(db, [
    { candidate: { vendorId: payout.vendorId }, requirement },
  ]);
  const jobTitle = shared.has(`${payout.vendorId}:${requirement.id}`)
    ? requirement.title
    : null;
  return createVendorNotifications(db, [
    {
      vendorId: payout.vendorId,
      kind: VENDOR_JOINED_KIND,
      documentKey: vendorPayoutChangeKey(change),
      message: vendorPayoutChangeMessage(
        { candidateName: candidate.name, jobTitle },
        change,
      ),
    },
  ]);
}
