import type { LeadSource } from "./leads.js";

/**
 * Candidate profile fields added for the old system's gap list (T-1647, FLOW-026 to FLOW-028): date of birth, gender,
 * sector and who the CV was shared with. Age is worked out from the date of birth, never stored.
 */
export const CANDIDATE_GENDERS = ["MALE", "FEMALE", "OTHER"] as const;
export type CandidateGender = (typeof CANDIDATE_GENDERS)[number];

export const CANDIDATE_GENDER_LABEL: Record<CandidateGender, string> = {
  MALE: "Male",
  FEMALE: "Female",
  OTHER: "Other",
};

export const CANDIDATE_SECTOR_MAX = 80;
export const CANDIDATE_CV_SHARED_WITH_MAX = 120;
/** Longest skills text, a comma-separated list typed or read from a resume (T-1713, FLOW-027). */
export const CANDIDATE_SKILLS_MAX = 500;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whole years between a `YYYY-MM-DD` birth date and a `YYYY-MM-DD` day; null for a bad date or a birth date after the day. */
export function ageOn(dateOfBirth: string, day: string): number | null {
  const birth = DAY.exec(dateOfBirth);
  const today = DAY.exec(day);
  if (!birth || !today) return null;
  const [by, bm, bd] = [Number(birth[1]), Number(birth[2]), Number(birth[3])];
  const [ty, tm, td] = [Number(today[1]), Number(today[2]), Number(today[3])];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age < 0 ? null : age;
}

/** Oldest age the candidate list filters by (T-2056). */
export const CANDIDATE_AGE_MAX = 100;

/** The `YYYY-MM-DD` day `years` whole years before `day`; a 29 February that year lacks becomes the 28th. Null for a bad day. */
export function yearsBefore(day: string, years: number): string | null {
  const m = DAY.exec(day);
  if (!m) return null;
  const year = Number(m[1]) - years;
  const month = Number(m[2]);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const date = Math.min(Number(m[3]), last);
  return `${String(year).padStart(4, "0")}-${m[2]}-${String(date).padStart(2, "0")}`;
}

/**
 * Where a candidate came from (T-2056, audit FLOW-027). The API's Prisma enum `CandidateSource` uses this list. Null on a
 * candidate means not recorded. A vendor's candidate is always `VENDOR`; a converted lead takes `candidateSourceOfLead`.
 */
export const CANDIDATE_SOURCES = ["PORTAL", "REFERRAL", "VENDOR", "WALK_IN", "WEBSITE", "OTHER"] as const;
export type CandidateSource = (typeof CANDIDATE_SOURCES)[number];

export const CANDIDATE_SOURCE_LABEL: Record<CandidateSource, string> = {
  PORTAL: "Job portal",
  REFERRAL: "Referral",
  VENDOR: "Vendor",
  WALK_IN: "Walk-in",
  WEBSITE: "Website",
  OTHER: "Other",
};

/** The candidate source a converted lead starts with: the job portals are Job portal, social channels Other. */
export function candidateSourceOfLead(source: LeadSource): CandidateSource {
  switch (source) {
    case "NAUKRI":
    case "LINKEDIN":
    case "INDEED":
    case "APNA":
    case "WORK_INDIA":
    case "SHINE":
    case "FOUNDIT":
      return "PORTAL";
    case "REFERRAL":
      return "REFERRAL";
    case "WALK_IN":
      return "WALK_IN";
    case "INSTAGRAM":
    case "FACEBOOK":
    case "WHATSAPP":
    case "OTHER":
      return "OTHER";
  }
}
