import type { Stage } from "@fa/shared";

/** The one stage the Selected tab lists (T-2360): Selected is not Joined, so Joined rows never show. */
export const SELECTED_STAGE = "SELECTED" satisfies Stage;

/** The `GET /submissions` query for the Selected tab: the caller's search and page, with the stage pinned last so nothing overrides it. */
export function selectedQuery<P extends object>(params: P): P & { stage: typeof SELECTED_STAGE } {
  return { ...params, stage: SELECTED_STAGE };
}
