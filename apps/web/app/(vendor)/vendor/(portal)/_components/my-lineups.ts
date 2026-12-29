import { clientDisplayName, lineupOutcomeLabel, VENDOR_CANDIDATE_STATUS_LABEL } from "@fa/shared";
import { requirementCode } from "@/lib/codes";
import { dueText, notDueText, formatBusinessDate, formatInterviewWhen } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { dayCount, PAYOUT_AWAITS_INVOICE, payoutSplitText, payoutWaitText } from "@/lib/vendor-payouts";
import type { VendorLineupRow } from "./queries";

const DASH = "—";

/** Under the payout: how late or soon it is, else what it waits for, worded as on the Payouts page (T-2507, T-2508). */
function dueOf(row: VendorLineupRow): string | null {
  if (row.payoutBucket === "EXPECTED") return payoutWaitText(row.payoutWaitsFor, row.dueOn);
  return dueText(row.dueInDays) ?? notDueText(row.payoutBucket);
}

/** The payout's amount; with none yet, whether the invoice sets it (T-2561), else a dash. */
function payoutOf(row: VendorLineupRow): string {
  if (row.payoutPaise !== null) return formatPaise(row.payoutPaise);
  return row.payoutAwaitsInvoice ? PAYOUT_AWAITS_INVOICE : DASH;
}

/** The text of a vendor Lineups row (T-2471): a dash for every missing value, never a guessed one. */
export function vendorLineupCells(row: VendorLineupRow, isMain: boolean) {
  return {
    // The Date column (T-2496, D-22496): the day of the latest outcome change, else of the move into the stage.
    date: formatBusinessDate(row.lineupDate),
    // The latest interview round, shown under the job, separate from the Date (T-2484).
    interview: row.interviewAt ? formatInterviewWhen(row.interviewAt, row.interviewTimeSet) : DASH,
    location: row.currentLocation?.trim() ? row.currentLocation : DASH,
    job: row.job ? `${clientDisplayName(row.job.clientName)} · ${requirementCode(row.job.code)} ${row.job.title}` : DASH,
    // Who at the vendor sent it: a seat by name, else the company itself (T-2561); never staff.
    reference: row.reference,
    // A dropped row reads as on My submissions: Rejected, Not interested or Dropped (T-2507); the rest by the
    // staff rule in one text (T-2515): a joined candidate is Joined, whatever outcome was set before.
    outcome: row.droppedAs ? VENDOR_CANDIDATE_STATUS_LABEL[row.droppedAs] : lineupOutcomeLabel(row, row.stageLabel),
    joiningDate: formatBusinessDate(row.joiningDate),
    // Its own candidate's EMP ID and last working day (T-2496, D-22496).
    employeeCode: row.employeeCode?.trim() ? row.employeeCode : DASH,
    lastWorkingDay: formatBusinessDate(row.lastWorkingDay),
    // A label only, no money (D-22496); every login sees it.
    replacement: row.replacement ? "Replacement" : null,
    // The vendor's own remark, its own column (T-2480): staff never overwrite it.
    vendorRemark: row.vendorRemark?.trim() ? row.vendorRemark : DASH,
    managerRemark: row.managerRemark?.trim() ? row.managerRemark : DASH,
    // A recruiter seat never gets the payout (D-22375): the column says so instead of a dash.
    payout: isMain ? payoutOf(row) : null,
    // Its own payout's due day (T-2496): the main login only, and nothing under the payout when there is none.
    due: isMain ? dueOf(row) : null,
    // The part due now and the part still expected, when the client paid in part (T-2508).
    split: isMain ? payoutSplitText({ payablePaise: row.payoutPayablePaise, expectedPaise: row.payoutExpectedPaise }) : null,
    paymentDays: isMain ? (row.paymentDays === null ? DASH : dayCount(row.paymentDays)) : null,
  };
}
