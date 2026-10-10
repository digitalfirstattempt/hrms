/**
 * Follow-ups are tasks of kind `FOLLOW_UP` (D-019), so a task write also changes what the Follow-ups page shows.
 * Every task write invalidates both modules' keys.
 */
export const TASK_WRITE_KEYS = [["tasks"], ["follow-ups"]] as const;

/** True while a status update for this task is in flight, so its menu can't send a second one. */
export function isUpdatingTask(update: { isPending: boolean; variables?: { id: string } }, taskId: string): boolean {
  return update.isPending && update.variables?.id === taskId;
}
