import { RATE_ESCALATION_KIND_LABEL } from "@fa/shared";
import { formatBusinessDate } from "@/lib/datetime";
import { basisPointsToPercentInput } from "@/lib/money";
import type { RateEscalation } from "./renewal-queries";

/** "+5% on 1 Apr 2027, then every 12 months" / "New terms on 1 Apr 2027, once". The numbers come from the API. */
export function escalationSummary(e: Pick<RateEscalation, "kind" | "basisPoints" | "nextOn" | "repeatMonths">): string {
  const what = e.kind === "PERCENT" && e.basisPoints !== null ? `+${basisPointsToPercentInput(e.basisPoints)}%` : RATE_ESCALATION_KIND_LABEL[e.kind];
  const when = `on ${formatBusinessDate(e.nextOn)}`;
  const again = e.repeatMonths === null ? "once" : e.repeatMonths % 12 === 0 ? `then every ${e.repeatMonths === 12 ? "year" : `${e.repeatMonths / 12} years`}` : `then every ${e.repeatMonths === 1 ? "month" : `${e.repeatMonths} months`}`;
  return `${what} ${when}, ${again}`;
}
