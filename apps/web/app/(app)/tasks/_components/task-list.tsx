"use client";

import { TASK_STATUS_LABEL, TASK_STATUSES, isOwner, isRecruiter, type Role, type TaskStatus } from "@fa/shared";
import { ListChecks, MoreVertical, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { TaskStatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { useCan } from "@/lib/permissions";
import { formatBusinessDate, todayInIndia } from "@/lib/datetime";
import type { SetParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "./confirm-dialog";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { ShowingChip } from "@/components/patterns/showing-chip";
import { SearchBox } from "@/components/patterns/search-box";
import { useArchiveTask, useTasks, useUpdateTask, type Task, type TaskView } from "./queries";
import { addPendingTask, isUpdatingTask, NO_PENDING_TASKS, removePendingTask, type PendingTasks } from "./task-writes";

const VIEW_LABEL: Record<TaskView, string> = {
  MINE: "Assigned to me",
  CREATED: "Given to others",
  ALL: "Everything I can see",
};

const ALL_STATUSES = "all";

/** Server-paginated task list with view, status and search filters. Filters and page live in the URL. */
export function TaskList({
  me,
  view,
  status,
  due,
  q,
  page,
  pageSize,
  onParams,
  onEdit,
}: {
  me: { id: string; role: Role };
  view: TaskView;
  status: TaskStatus | undefined;
  /** Only open tasks due today or overdue, the number on the dashboard's tile (T-2507). */
  due: boolean;
  q: string;
  page: number;
  pageSize: number;
  onParams: SetParams;
  onEdit: (task: Task) => void;
}) {
  const { data, isPending, error, isFetching } = useTasks({ kind: "TASK", view, status, due: due ? "DUE" : undefined, q: q || undefined, page, pageSize });
  useClampPage(data, (p) => onParams({ page: p > 1 ? String(p) : null }));
  const update = useUpdateTask();
  const [pending, setPending] = useState<PendingTasks>(NO_PENDING_TASKS);
  const archive = useArchiveTask();
  const [removing, setRemoving] = useState<Task | null>(null);
  const today = todayInIndia();
  // A recruiter sees only their own tasks, so "everything" adds nothing for them.
  const views: TaskView[] = isRecruiter(me.role) ? ["MINE", "CREATED"] : ["MINE", "CREATED", "ALL"];

  const mayAdd = useCan("tasks", "create");
  const mayEdit = useCan("tasks", "edit");
  const mayRemove = useCan("tasks", "delete");
  const isCreator = (task: Task) => isOwner(me.role) || task.createdBy.id === me.id;
  const canMove = (task: Task) => mayEdit && (isCreator(task) || task.assignee.id === me.id);
  const canRemove = (task: Task) => mayRemove && isCreator(task);

  // mutateAsync, not mutate: per-call callbacks of `mutate` only fire for the latest call, so an earlier task's toast would be lost.
  const setStatus = async (task: Task, value: string) => {
    const next = TASK_STATUSES.find((s) => s === value);
    if (!next || next === task.status || isUpdatingTask(pending, task.id)) return;
    setPending((current) => addPendingTask(current, task.id));
    try {
      await update.mutateAsync({ id: task.id, body: { status: next } });
      toast.success(`Marked ${TASK_STATUS_LABEL[next].toLowerCase()}.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setPending((current) => removePendingTask(current, task.id));
    }
  };

  const onRemove = () => {
    if (!removing) return;
    archive.mutate(removing.id, {
      onSuccess: () => {
        toast.success("Task removed.");
        setRemoving(null);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Select value={view} onValueChange={(v) => onParams({ show: v === "MINE" ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-52" aria-label="Whose tasks">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {views.map((v) => (
              <SelectItem key={v} value={v}>
                {VIEW_LABEL[v]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status ?? ALL_STATUSES} onValueChange={(v) => onParams({ status: v === ALL_STATUSES ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-40" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_STATUSES}>Any status</SelectItem>
            {TASK_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {TASK_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <SearchBox value={q} onSearch={(value) => onParams({ q: value, page: null })} placeholder="Search tasks" label="Search tasks" />
      </div>
      {due && <ShowingChip label="Due today or overdue" onClear={() => onParams({ due: null, page: null })} />}

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title={q || status || due ? "No tasks match" : "No tasks here yet"}
          hint={q || status || due ? "Try another search or status." : mayAdd ? "Add a task for yourself or your team." : "Tasks show here once someone gives you one."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Task</TableHead>
                <TableHead className="text-overline uppercase">Assigned to</TableHead>
                <TableHead className="text-overline uppercase">Due</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="text-overline uppercase">Given by</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((task) => {
                const overdue = task.dueDate !== null && task.dueDate < today && task.status !== "DONE";
                return (
                  <TableRow key={task.id}>
                    <TableCell className="min-w-48 max-w-80">
                      <p className={cn("font-medium whitespace-normal", task.status === "DONE" && "text-muted-foreground line-through")}>{task.title}</p>
                      {task.notes && <p className="line-clamp-1 text-xs whitespace-normal text-muted-foreground">{task.notes}</p>}
                    </TableCell>
                    <TableCell>{task.assignee.id === me.id ? "You" : task.assignee.name}</TableCell>
                    <TableCell className={cn("whitespace-nowrap", overdue && "font-medium text-danger")}>
                      {formatBusinessDate(task.dueDate)}
                      {overdue && <span className="sr-only"> (overdue)</span>}
                    </TableCell>
                    <TableCell>
                      <TaskStatusBadge status={task.status} />
                    </TableCell>
                    <TableCell>{task.createdBy.id === me.id ? "You" : task.createdBy.name}</TableCell>
                    <TableCell>
                      {(canMove(task) || canRemove(task)) && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${task.title}`}>
                              <MoreVertical />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-auto min-w-48">
                            {canMove(task) && (
                              <>
                                <DropdownMenuLabel>Status</DropdownMenuLabel>
                                <DropdownMenuRadioGroup value={task.status} onValueChange={(v) => setStatus(task, v)}>
                                  {TASK_STATUSES.map((s) => (
                                    <DropdownMenuRadioItem key={s} value={s} disabled={isUpdatingTask(pending, task.id)}>
                                      {TASK_STATUS_LABEL[s]}
                                    </DropdownMenuRadioItem>
                                  ))}
                                </DropdownMenuRadioGroup>
                              </>
                            )}
                            {canMove(task) && isCreator(task) && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={() => onEdit(task)}>
                                  <Pencil /> Edit
                                </DropdownMenuItem>
                              </>
                            )}
                            {canRemove(task) && (
                              <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(task)}>
                                <Trash2 /> Remove
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => onParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove this task?"
        description={removing ? `"${removing.title}" leaves everyone's list.` : ""}
        confirmLabel="Remove task"
        pending={archive.isPending}
        onConfirm={onRemove}
      />
    </div>
  );
}
