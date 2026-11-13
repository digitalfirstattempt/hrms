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
