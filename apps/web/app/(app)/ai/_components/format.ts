/** What the assistant looked up, as the short names shown under an answer. Unknown names show as they are. */
const LOOKUP_LABEL: Record<string, string> = {
  pipeline_summary: "Pipeline counts",
  run_report: "Report",
  find_requirements: "Jobs",
  find_candidates: "Candidates",
};

export function lookupLabel(name: string): string {
  return LOOKUP_LABEL[name] ?? name;
}

/** The lookups of one answer, each name once, in the order first used: "Pipeline counts, Jobs". */
export function lookupSummary(lookups: string[]): string {
  return [...new Set(lookups)].map(lookupLabel).join(", ");
}

/** Questions the empty chat offers. They cover counts, a breakdown and matching. */
export const SUGGESTIONS = [
  "How many joinings this month?",
  "Which recruiters made the most submissions this month?",
  "Which candidates fit my newest open job?",
] as const;
