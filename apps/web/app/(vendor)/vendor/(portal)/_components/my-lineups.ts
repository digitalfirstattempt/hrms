import { clientDisplayName, lineupOutcomeLabel, VENDOR_CANDIDATE_STATUS_LABEL } from "@fa/shared";
import { requirementCode } from "@/lib/codes";
import { dueText, formatBusinessDate, formatInterviewWhen } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import type { VendorLineupRow } from "./queries";

const DASH = "—";

/** Why a payout has no due day yet, worded as on the Payouts page (T-2507); the due day itself comes from the API. */
const NOT_DUE_TEXT: Partial<Record<NonNullable<VendorLineupRow["payoutBucket"]>, string>> = { EXPECTED: "Once the client pays", HELD: "On hold" };

/** The text of a vendor Lineups row (T-2471): a dash for every missing value, never a guessed one. */
export function vendorLineupCells(row: VendorLineupRow, isMain: boolean) {
  return {
    // The Date column (T-2496, D-22496): the day of the latest outcome change, else of the move into the stage.
    date: formatBusinessDate(row.lineupDate),
    // The latest interview round, shown under the job, separate from the Date (T-2484).
    interview: row.interviewAt ? formatInterviewWhen(row.interviewAt, row.interviewTimeSet) : DASH,
    location: row.currentLocation?.trim() ? row.currentLocation : DASH,
    job: row.job ? `${clientDisplayName(row.job.clientName)} · ${requirementCode(row.job.code)} ${row.job.title}` : DASH,
    // A dropped row reads as on My submissions: Rejected, Not interested or Dropped (T-2507); the rest as on staff Lineups.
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
    payout: isMain ? (row.payoutPaise === null ? DASH : formatPaise(row.payoutPaise)) : null,
    // Its own payout's due day (T-2496): the main login only, and nothing under the payout when there is none.
    due: isMain ? (dueText(row.dueInDays) ?? (row.payoutBucket && NOT_DUE_TEXT[row.payoutBucket]) ?? null) : null,
    paymentDays: isMain ? (row.paymentDays === null ? DASH : row.paymentDays === 1 ? "1 day" : `${row.paymentDays} days`) : null,
  };
}
