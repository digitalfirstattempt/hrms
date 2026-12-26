import { stageApprovalFrom, type Role, type Stage, type StageApproval } from "@fa/shared";
import type { components } from "@/lib/api/schema";

/** What the approval rule reads of a candidate on a job. A `Submission` and an `Interview`'s `submission` both carry it. */
export type ApprovalRow = Pick<components["schemas"]["SubmissionResponse"], "stage" | "confirmsJoined" | "decidesStage" | "joiningDate" | "hasJoined" | "joiningConfirmer" | "stageApprover">;

/**
 * Whether a move to `to` is a request and to whom, null for a direct move (T-2516, D-22516): the shared rule the API
 * applies, over what the API said of the caller (`confirmsJoined`, `decidesStage`).
 */
export function moveAsks(role: Role, row: Pick<ApprovalRow, "stage" | "confirmsJoined" | "decidesStage" | "joiningDate" | "hasJoined">, to: Stage): StageApproval | null {
  return stageApprovalFrom(role, { from: row.stage, to, hasJoining: row.joiningDate !== null, hasJoined: row.hasJoined }, row);
}

/** Who approves a request, to end a sentence with: "Deepa, the client's Manager". No active Manager = the Owner. */
export function approverText(asks: StageApproval, row: Pick<ApprovalRow, "joiningConfirmer" | "stageApprover">): string {
  if (asks === "CLIENT_MANAGER") return row.stageApprover ? `${row.stageApprover.name}, the client's Manager` : "the Owner";
  const owner = `${row.joiningConfirmer.name}, the onboarding owner`;
  return asks === "JOINING_DECIDERS" ? `${owner}, or the client's Manager` : owner;
}
