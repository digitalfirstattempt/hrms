import { POSITION_OUTCOME_LABEL, type PositionOutcome } from "@fa/shared";
import Link from "next/link";
import { positionOutcomeHref } from "./format";

/**
 * One position count (T-2493, D-22493): a link to the requirement's candidates in that bucket, so the number opens the
 * people behind it. A zero stays plain text: there is nobody to open.
 */
export function PositionCountLink({ requirementId, outcome, count }: { requirementId: string; outcome: PositionOutcome; count: number }) {
  if (count === 0) return <span className="tabular">0</span>;
  return (
    <Link
      href={positionOutcomeHref(requirementId, outcome)}
      aria-label={`${count} ${POSITION_OUTCOME_LABEL[outcome].toLowerCase()}, open the candidates`}
      className="tabular rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {count}
    </Link>
  );
}
