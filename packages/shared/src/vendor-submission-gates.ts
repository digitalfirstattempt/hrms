/**
 * What a vendor's candidate must have before it can be put forward for a job (T-881, D-180), in the order a vendor is
 * told about a gap. One list for both sides (T-2396): the API refuses a put-forward on it (`gateProblem`) and the
 * portal's submit wizard asks for every one of them, because a vendor cannot edit a saved candidate.
 */
export const VENDOR_SUBMISSION_GATE_FIELDS = ["resume", "experienceMonths", "currentLocation", "currentCtcPaise", "expectedCtcPaise", "noticePeriodDays"] as const;
export type VendorSubmissionGateField = (typeof VENDOR_SUBMISSION_GATE_FIELDS)[number];

/** The words for a gap, as they stand in a sentence ("Ask First Attempt to complete: expected CTC."). */
export const VENDOR_SUBMISSION_GATE_LABEL: Record<VendorSubmissionGateField, string> = {
  resume: "resume",
  experienceMonths: "experience",
  currentLocation: "current location",
  currentCtcPaise: "current CTC",
  expectedCtcPaise: "expected CTC",
  noticePeriodDays: "notice period",
};

/** The gate's view of a candidate. `resume` is anything that proves a stored file (a key, the file's metadata) or null. */
export type VendorSubmissionGateValues = {
  resume: unknown;
  experienceMonths: number | null;
  currentLocation: string | null;
  currentCtcPaise: number | null;
  expectedCtcPaise: number | null;
  noticePeriodDays: number | null;
};

/** The gate fields the candidate lacks, in list order: a null value, or a location that is only spaces. Zero is a value. */
export function missingVendorGateFields(candidate: VendorSubmissionGateValues): VendorSubmissionGateField[] {
  return VENDOR_SUBMISSION_GATE_FIELDS.filter((field) => {
    if (field === "currentLocation") return (candidate.currentLocation ?? "").trim() === "";
    if (field === "resume") return candidate.resume === null || candidate.resume === undefined;
    return candidate[field] === null;
  });
}
