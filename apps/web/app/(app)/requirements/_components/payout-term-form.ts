import { PAYOUT_TERM_KIND_LABEL, payoutTermError, type PayoutSlabTier, type PayoutTermKind } from "@fa/shared";
import { basisPointsToPercentInput, formatPaise, paiseToRupeeInput, percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";

export type PayoutTermFields = { kind: PayoutTermKind; amount: string; percent: string; slabs: string };
type TermValues = { kind: PayoutTermKind; amountPaise: number | null; basisPoints: number | null; slabs: readonly PayoutSlabTier[] | null };

/** The one-line wording of a saved term, for the list. */
export function payoutTermSummary(t: TermValues): string {
  if (t.kind === "FLAT_PER_JOINING") return `${formatPaise(t.amountPaise ?? 0)} per joining`;
  if (t.kind === "PERCENT_OF_REVENUE") return `${basisPointsToPercentInput(t.basisPoints ?? 0)}% of revenue received`;
  return (t.slabs ?? []).map((s) => `${s.fromJoinings}+ joinings: ${formatPaise(s.amountPaise)} each`).join(", ");
}

/** A saved term as the form's text fields; slabs are one "joinings amount" pair per line. */
export function fieldsOfTerm(t: TermValues | null): PayoutTermFields {
  return {
    kind: t?.kind ?? "FLAT_PER_JOINING",
    amount: t?.amountPaise != null ? paiseToRupeeInput(t.amountPaise) : "",
    percent: t?.basisPoints != null ? basisPointsToPercentInput(t.basisPoints) : "",
    slabs: (t?.slabs ?? []).map((s) => `${s.fromJoinings} ${paiseToRupeeInput(s.amountPaise)}`).join("\n"),
  };
}

type Body = { kind: PayoutTermKind; amountPaise: number | null; basisPoints: number | null; slabs: PayoutSlabTier[] | null };

/** The request body for the form's text, or a sentence saying what is wrong. Only the field of the kind is sent. */
export function termBodyOfFields(f: PayoutTermFields): { body: Body } | { error: string } {
  let amountPaise: number | null = null;
  let basisPoints: number | null = null;
  let slabs: PayoutSlabTier[] | null = null;
  if (f.kind === "FLAT_PER_JOINING") {
    const paise = rupeeInputToPaise(f.amount);
    if (paise === undefined) return { error: "Enter the amount in rupees, for example 5000." };
    amountPaise = paise;
  } else if (f.kind === "PERCENT_OF_REVENUE") {
    basisPoints = f.percent.trim() === "" ? null : percentInputToBasisPoints(f.percent);
    if (basisPoints === null && f.percent.trim() !== "") return { error: "Enter a percent such as 8.33." };
  } else {
    slabs = [];
    for (const line of f.slabs.split("\n").map((l) => l.trim()).filter(Boolean)) {
      const [count, amount, ...rest] = line.split(/\s+/);
      const joinings = Number(count);
      const paise = rupeeInputToPaise(amount ?? "");
      if (rest.length > 0 || !Number.isInteger(joinings) || paise == null) {
        return { error: `Write each tier as joinings then rupees, for example "3 8000". Check: ${line}` };
      }
      slabs.push({ fromJoinings: joinings, amountPaise: paise });
    }
  }
  const body: Body = { kind: f.kind, amountPaise, basisPoints, slabs };
  const problem = payoutTermError(body);
  return problem ? { error: problem } : { body };
}

/** A term against the client fee, as the API sends it to the Owner and Managers (T-2431, CH-04). */
type TermMargin = { clientFeePaise: number; maxPayoutPaise: number; marginPaise: number; negativeMargin: boolean };
/** The client fee the margins compare with, or why there is none yet. */
type ClientFee = { clientFeePaise: number | null; reason: string | null };

/**
 * The margin line of one term and, when the payout can exceed the client fee, a warning sentence (T-2431, CH-04). It only
 * prints the API's numbers; the warning never blocks saving. Null without a margin (no fee to compare with, or a reader
 * the API sent none to).
 */
export function marginNote(margin: TermMargin | null): { text: string; warning: string | null } | null {
  if (!margin) return null;
  const text = `Most it pays per joining: ${formatPaise(margin.maxPayoutPaise)}. Margin: ${formatPaise(margin.marginPaise)}.`;
  const warning = margin.negativeMargin
    ? `This payout can be ${formatPaise(-margin.marginPaise)} more than the client fee for one joining.`
    : null;
  return { text, warning };
}

/**
 * The line under the heading: the client fee one joining is compared with, or, when it cannot be worked out, the API's
 * reason and that no warning shows (T-2431). Null for a reader the API sent no fee to.
 */
export function clientFeeNote(clientFee: ClientFee | null): string | null {
  if (!clientFee) return null;
  if (clientFee.clientFeePaise !== null) return `Client fee for one joining: ${formatPaise(clientFee.clientFeePaise)}.`;
  return `No margin is shown. ${clientFee.reason ?? ""}`.trim();
}

/** A term with its kind, for the history: "Flat per joining: ₹5,000.00 per joining". */
export function payoutTermText(t: TermValues): string {
  return `${PAYOUT_TERM_KIND_LABEL[t.kind]}: ${payoutTermSummary(t)}`;
}

/**
 * What one history row says moved (from → to). A first set has no "from" and a clear no "to". The API sends no margin
 * or client fee in the history, so nothing here can show client revenue.
 */
export function payoutTermChangeText(change: { from: TermValues | null; to: TermValues | null }): string {
  if (!change.from && !change.to) return "No term";
  if (!change.from && change.to) return `Set to ${payoutTermText(change.to)}`;
  if (change.from && !change.to) return `Cleared (was ${payoutTermText(change.from)})`;
  return `${payoutTermText(change.from as TermValues)} → ${payoutTermText(change.to as TermValues)}`;
}

/** Who "Set for all" sets: the API's `applyTo`. */
export type SameTermTarget = "RECRUITERS" | "VENDORS" | "ALL";

/** The choices "Set for all" offers: only the groups the job has anyone in, both together when it has both. */
export function sameTermTargets(recruiters: number, vendors: number): { value: SameTermTarget; label: string }[] {
  const out: { value: SameTermTarget; label: string }[] = [];
  if (recruiters > 0) out.push({ value: "RECRUITERS", label: `All recruiters (${recruiters})` });
  if (vendors > 0) out.push({ value: "VENDORS", label: `All vendors (${vendors})` });
  if (recruiters > 0 && vendors > 0) out.push({ value: "ALL", label: `All recruiters and vendors (${recruiters + vendors})` });
  return out;
}

/** The one sentence of the confirm step: who gets the term, and that their own terms are replaced. */
export function sameTermConfirmText(target: SameTermTarget, recruiters: number, vendors: number, term: TermValues): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const who =
    target === "RECRUITERS"
      ? plural(recruiters, "recruiter", "recruiters")
      : target === "VENDORS"
        ? plural(vendors, "vendor", "vendors")
        : `${plural(recruiters, "recruiter", "recruiters")} and ${plural(vendors, "vendor", "vendors")}`;
  return `${who} will be paid ${payoutTermText(term)}. Any term they have now on this job is replaced.`;
}
