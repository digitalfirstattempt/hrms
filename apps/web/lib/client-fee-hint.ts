import type { Stage } from "@fa/shared";

/**
 * The hint under a client fee the filter total leaves out (T-2484, T-2508, D-22508a), on Lineups and Joinings alike: the
 * API sends `billable: false` for a placement dropped before joining or inside the replacement period (unless
 * the client's drop rule is Full, T-2523), or a dropped
 * selection of a client billed per selection ("Not billable"), or one not joined yet ("Not billable yet"). Null when it is
 * billable, there is no fee to show, or the API sent no flag for the role.
 */
export function clientFeeHint(row: { billable?: boolean; clientFeePaise?: number | null; stage: Stage }): string | null {
  if (row.billable !== false || row.clientFeePaise === null || row.clientFeePaise === undefined) return null;
  return row.stage === "DROPPED" ? "Not billable" : "Not billable yet";
}
