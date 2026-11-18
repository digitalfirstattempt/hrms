import { basisPointsToPercentInput, formatPaise, percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";

/** The JD fields of a requirement body (T-1643, T-1697). The commercials are sent only by a fee role. */
export type JdBody = {
  experienceMinYears: number | null;
  experienceMaxYears: number | null;
  salaryMinPaise: number | null;
  salaryMaxPaise: number | null;
  qualification: string | null;
  ageMin: number | null;
  ageMax: number | null;
  industry: string | null;
  feePercentBp?: number | null;
  replacementDays?: number | null;
};

/** The form's text for the JD fields, keyed by the API property the field shows errors for. */
export type JdText = {
  experienceMinYears: string;
  experienceMaxYears: string;
  salaryMinPaise: string;
  salaryMaxPaise: string;
  qualification: string;
  ageMin: string;
  ageMax: string;
  industry: string;
  feePercentBp: string;
  replacementDays: string;
};

export type JdErrors = Partial<Record<keyof JdText, string>>;

/** A whole number from `low` to `high`; empty is `null`; anything else is `undefined`. */
function whole(text: string, low: number, high: number): number | null | undefined {
  const clean = text.trim();
  if (clean === "") return null;
  if (!/^\d+$/.test(clean)) return undefined;
  const n = Number(clean);
  return n >= low && n <= high ? n : undefined;
}

/**
 * The request fields for the form's JD text, or a sentence per field that is wrong. The API checks
 * the same limits (`CreateRequirementDto`) and the ranges (`assertJdRanges`); these only answer sooner.
 */
export function jdBodyOfText(t: JdText, withCommercials: boolean): { body: JdBody } | { errors: JdErrors } {
  const errors: JdErrors = {};
  const years = (key: "experienceMinYears" | "experienceMaxYears") => {
    const v = whole(t[key], 0, 60);
    if (v === undefined) errors[key] = "Enter whole years from 0 to 60.";
    return v ?? null;
  };
  const age = (key: "ageMin" | "ageMax") => {
    const v = whole(t[key], 14, 100);
    if (v === undefined) errors[key] = "Enter an age from 14 to 100.";
    return v ?? null;
  };
  const salary = (key: "salaryMinPaise" | "salaryMaxPaise") => {
    const v = rupeeInputToPaise(t[key]);
    if (v === undefined) errors[key] = "Enter rupees, like 25000.";
    return v ?? null;
  };
  const body: JdBody = {
    experienceMinYears: years("experienceMinYears"),
    experienceMaxYears: years("experienceMaxYears"),
    salaryMinPaise: salary("salaryMinPaise"),
    salaryMaxPaise: salary("salaryMaxPaise"),
    qualification: t.qualification.trim() || null,
    ageMin: age("ageMin"),
    ageMax: age("ageMax"),
    industry: t.industry.trim() || null,
  };
  const ranges: [number | null, number | null, keyof JdText, string][] = [
    [body.experienceMinYears, body.experienceMaxYears, "experienceMaxYears", "experience"],
    [body.salaryMinPaise, body.salaryMaxPaise, "salaryMaxPaise", "salary"],
    [body.ageMin, body.ageMax, "ageMax", "age"],
  ];
  for (const [min, max, key, name] of ranges) {
    if (min !== null && max !== null && min > max && !errors[key]) errors[key] = `The maximum ${name} cannot be below the minimum.`;
  }
  if (withCommercials) {
    const percent = t.feePercentBp.trim();
    const bp = percent === "" ? null : percentInputToBasisPoints(percent);
    if (bp === null && percent !== "") errors.feePercentBp = "Enter a percent such as 8.33.";
    else if (bp !== null && bp > 10000) errors.feePercentBp = "The fee percent cannot pass 100.";
    body.feePercentBp = bp;
    const days = whole(t.replacementDays, 0, 3650);
    if (days === undefined) errors.replacementDays = "Enter whole days from 0 to 3650.";
    body.replacementDays = days ?? null;
  }
  return Object.keys(errors).length > 0 ? { errors } : { body };
}

/** A min to max pair in words, or `null` when neither is set: "2 to 5 years", "From 2 years", "Up to 5 years". */
export function rangeText(min: number | null, max: number | null, format: (n: number) => string): string | null {
  if (min !== null && max !== null) return min === max ? format(min) : `${format(min)} to ${format(max)}`;
  if (min !== null) return `From ${format(min)}`;
  if (max !== null) return `Up to ${format(max)}`;
  return null;
}

export const yearsText = (n: number) => `${n} ${n === 1 ? "year" : "years"}`;

/** A range of years in words: "2 to 5 years", "From 1 year", "Up to 5 years"; `null` when neither is set. */
export function yearsRange(min: number | null, max: number | null): string | null {
  if (min !== null && max !== null && min !== max) return `${min} to ${max} years`;
  return rangeText(min, max, yearsText);
}
export const salaryText = (paise: number) => formatPaise(paise);
export const percentText = (bp: number) => `${basisPointsToPercentInput(bp)}%`;
