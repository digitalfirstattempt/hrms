import {
  missingVendorGateFields,
  VENDOR_SUBMISSION_GATE_LABEL,
} from '@fa/shared';

/** The candidate columns a vendor submission is checked on (T-881, D-180). */
export type GateCandidate = {
  resumeKey: string | null;
  currentLocation: string | null;
  experienceMonths: number | null;
  currentCtcPaise: number | null;
  expectedCtcPaise: number | null;
  noticePeriodDays: number | null;
};

/**
 * The sentence a vendor reads when a gate fails. It names every gap and says who can close it: the
 * vendor uploads the resume, but cannot edit a saved candidate, so the rest is for First Attempt.
 * The gates and their order are `VENDOR_SUBMISSION_GATE_FIELDS` in `@fa/shared` (T-2396): the portal's
 * submit wizard asks for the same fields, so a new gate is added there, never here alone.
 */
export function gateProblem(candidate: GateCandidate): string | null {
  const { resumeKey, ...fields } = candidate;
  const failed = missingVendorGateFields({ ...fields, resume: resumeKey });
  if (failed.length === 0) return null;
  const rest = failed
    .filter((field) => field !== 'resume')
    .map((field) => VENDOR_SUBMISSION_GATE_LABEL[field]);
  const steps = [
    failed.length > rest.length ? 'Upload the resume.' : null,
    rest.length > 0
      ? `Ask First Attempt to complete: ${rest.join(', ')}.`
      : null,
  ];
  return `This candidate is not ready to submit. ${steps.filter(Boolean).join(' ')}`;
}
