import { POST_INTERVIEW_STATUS_LABEL } from "@fa/shared";
import { requirementCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import type { VendorLineupRow } from "./queries";

const DASH = "—";

/** The text of a vendor Lineups row (T-2471): a dash for every missing value, never a guessed one. */
export function vendorLineupCells(row: VendorLineupRow, isMain: boolean) {
  return {
    location: row.currentLocation?.trim() ? row.currentLocation : DASH,
    job: row.job ? `${row.job.clientName ?? "Confidential client"} · ${requirementCode(row.job.code)} ${row.job.title}` : DASH,
    outcome: row.postInterviewStatus ? POST_INTERVIEW_STATUS_LABEL[row.postInterviewStatus] : row.stageLabel,
    joiningDate: formatBusinessDate(row.joiningDate),
    // The vendor's own remark, its own column (T-2480): staff never overwrite it.
    vendorRemark: row.vendorRemark?.trim() ? row.vendorRemark : DASH,
    managerRemark: row.managerRemark?.trim() ? row.managerRemark : DASH,
    // A recruiter seat never gets the payout (D-22375): the column says so instead of a dash.
    payout: isMain ? (row.payoutPaise === null ? DASH : formatPaise(row.payoutPaise)) : null,
    paymentDays: isMain ? (row.paymentDays === null ? DASH : row.paymentDays === 1 ? "1 day" : `${row.paymentDays} days`) : null,
  };
}
