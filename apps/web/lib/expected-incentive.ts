import type { components } from "@/lib/api/schema";
import { dueText, notDueText } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";

type ExpectedLine = components["schemas"]["ExpectedIncentiveLine"];

/** An incentive not raised yet (T-2514, D-22514): how much and when, both as text. */
export type ExpectedText = { amount: string; due: string };

/** The payout text of a joining that a monthly slab counts (T-2505, D-22505); Lineups links it to Incentives. */
export const IN_MONTHLY_SLAB = "In monthly slab";

/** Amount and due text of one expected incentive, always labelled Expected: a day ahead, due now, or on the client's payment. */
export function expectedText(line: Pick<ExpectedLine, "state" | "amountPaise" | "dueInDays">): ExpectedText {
  const amount = line.amountPaise === null ? "Expected" : `Expected ${formatPaise(line.amountPaise)}`;
  if (line.state === "NO_FEE") return { amount, due: "Once the client fee is set" };
  if (line.state === "WAITS_FOR_CLIENT") return { amount, due: notDueText("EXPECTED") ?? "" };
  // Due already: the next sweep raises it, so it is not overdue.
  return { amount, due: line.dueInDays !== null && line.dueInDays > 0 ? (dueText(line.dueInDays) ?? "") : "Due now" };
}

/** The fields Lineups and Joinings send for the recruiter payout of a joining. */
type PayoutFields = components["schemas"]["JoiningAmounts"];

/** The recruiter payout cell: `text`, when an expected one falls due, and what more is expected beside either. */
export type RecruiterPayoutText = { text: string; expectedDue: string | null; more: string | null };

/**
 * The recruiter payout of one joining in words, the same on Lineups and Joinings (T-2514, D-22514): the raised amount
 * (a real ₹0 included) with anything still expected beside it, never added; else the expected amount and when; else "In
 * monthly slab"; else a dash. What waits for the client beside a dated amount is said apart, since it has no due day. A
 * fee not set yet says so unless a slab pays the joining.
 */
export function recruiterPayoutText(
  row: { raisedPaise: number | null } & Pick<
    PayoutFields,
    "expectedPaise" | "expectedDueInDays" | "expectedState" | "expectedWaitingPaise" | "inMonthlySlab"
  >,
): RecruiterPayoutText {
  const expected = row.expectedState === null ? null : expectedText({ state: row.expectedState, amountPaise: row.expectedPaise, dueInDays: row.expectedDueInDays });
  const waiting = row.expectedWaitingPaise === null ? null : `plus expected ${formatPaise(row.expectedWaitingPaise)} once the client pays`;
  if (row.raisedPaise !== null) {
    return { text: formatPaise(row.raisedPaise), expectedDue: null, more: expected && joinParts(expected.amount, expected.due, waiting) };
  }
  if (expected && !(row.expectedPaise === null && row.inMonthlySlab)) return { text: expected.amount, expectedDue: expected.due, more: waiting };
  return { text: row.inMonthlySlab ? IN_MONTHLY_SLAB : "—", expectedDue: null, more: null };
}

function joinParts(...parts: (string | null)[]): string {
  return parts.filter((part) => part !== null).join(" · ");
}
