/**
 * Follow-ups are tasks of kind `FOLLOW_UP` (D-019), so a task write also changes what the Follow-ups page shows.
 * Every task write invalidates both modules' keys.
 */
export const TASK_WRITE_KEYS = [["tasks"], ["follow-ups"]] as const;

/**
 * Task ids with a status update in flight. One `useMutation` holds only the latest call's `variables`, so a pick on
 * task B would re-enable task A's menu while A's PATCH is still pending (T-037). Pending is tracked per id instead.
 */
export type PendingTasks = ReadonlySet<string>;

export const NO_PENDING_TASKS: PendingTasks = new Set();

export function addPendingTask(pending: PendingTasks, taskId: string): PendingTasks {
  return new Set(pending).add(taskId);
}

export function removePendingTask(pending: PendingTasks, taskId: string): PendingTasks {
  const next = new Set(pending);
  next.delete(taskId);
  return next;
}

/** True while a status update for this task is in flight, so its menu can't send a second one. */
export function isUpdatingTask(pending: PendingTasks, taskId: string): boolean {
  return pending.has(taskId);
}
