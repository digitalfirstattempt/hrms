/** The candidate columns a vendor submission is checked on (T-881, D-180). */
export type GateCandidate = {
  resumeKey: string | null;
  currentLocation: string | null;
  experienceMonths: number | null;
  currentCtcPaise: number | null;
  expectedCtcPaise: number | null;
  noticePeriodDays: number | null;
};

/** The gates in the order a vendor is told about them. `ok` is true when the candidate passes. */
const GATES: { label: string; ok: (c: GateCandidate) => boolean }[] = [
  { label: 'resume', ok: (c) => c.resumeKey !== null },
  { label: 'experience', ok: (c) => c.experienceMonths !== null },
  {
    label: 'current location',
    ok: (c) => (c.currentLocation ?? '').trim() !== '',
  },
  { label: 'current CTC', ok: (c) => c.currentCtcPaise !== null },
  { label: 'expected CTC', ok: (c) => c.expectedCtcPaise !== null },
  { label: 'notice period', ok: (c) => c.noticePeriodDays !== null },
];

/**
 * The sentence a vendor reads when a gate fails. It names every gap and says who can close it: the
 * vendor uploads the resume, but cannot edit a saved candidate, so the rest is for First Attempt.
 */
export function gateProblem(candidate: GateCandidate): string | null {
  const failed = GATES.filter((g) => !g.ok(candidate)).map((g) => g.label);
  if (failed.length === 0) return null;
  const rest = failed.filter((label) => label !== 'resume');
  const steps = [
    failed.length > rest.length ? 'Upload the resume.' : null,
    rest.length > 0
      ? `Ask First Attempt to complete: ${rest.join(', ')}.`
      : null,
  ];
  return `This candidate is not ready to submit. ${steps.filter(Boolean).join(' ')}`;
}
