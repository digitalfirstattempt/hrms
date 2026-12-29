import { DEFAULT_VENDOR_TREND_PERIOD, VENDOR_TREND_PERIODS, type VendorTrendPeriod } from "@fa/shared";
import type { VendorTrends } from "./queries";
import { NOT_PUT_FORWARD_LABEL, vendorStageLabel } from "./submission-timeline";

/** The charts' period from `?months` (T-2375d): 3, 6 or 12, anything else is the default. */
export function trendPeriod(param: string): VendorTrendPeriod {
  return VENDOR_TREND_PERIODS.find((months) => String(months) === param) ?? DEFAULT_VENDOR_TREND_PERIOD;
}

/** A period as its select prints it. */
export const trendPeriodLabel = (months: VendorTrendPeriod) => `Last ${months} months`;

/** The stage breakdown as rows: the name My submissions prints for the stage, how many, and the bar's length against the longest one (0 to 100). */
export function stageRows(stages: VendorTrends["stages"]): { key: string; label: string; count: number; percent: number }[] {
  const longest = Math.max(1, ...stages.map((s) => s.count));
  return stages.map(({ stage, label, count }) => ({
    key: stage ?? "none",
    label: stage ? vendorStageLabel(stage, label) : NOT_PUT_FORWARD_LABEL,
    count,
    percent: (count / longest) * 100,
  }));
}
