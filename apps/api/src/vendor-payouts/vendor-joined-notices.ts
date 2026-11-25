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

/** What a vendor's joined notice says: its own candidate and job, never the client, a fee or a staff note (D-041). */
export type VendorJoinedFacts = {
  candidateName: string;
  /** The job's title when the job is shared with the vendor (D-22200), else null. */
  jobTitle: string | null;
  /** `YYYY-MM-DD`. */
  joiningDay: string;
  /** The vendor's payout row, or null while a percent-of-revenue term waits for the invoice or the vendor has no terms. */
  payout: { amountPaise: number; dueDay: string } | null;
  /** With no payout: true when the vendor has no payout terms at all (T-2341a), so no invoice will price it. */
  noTerms?: boolean;
};

function joinedPart(facts: VendorJoinedFacts): string {
  const job = facts.jobTitle === null ? '' : ` for ${facts.jobTitle}`;
  return `${facts.candidateName} joined${job} on ${sentenceDay(facts.joiningDay)}.`;
}

function payoutPart(payout: { amountPaise: number; dueDay: string }): string {
  return `Your payout is ${formatRupees(payout.amountPaise)}, due on ${sentenceDay(payout.dueDay)}.`;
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
    payout: { amountPaise: number; dueDay: string };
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
    payout: { id: string; amountPaise: number; dueDay: string } | null;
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
