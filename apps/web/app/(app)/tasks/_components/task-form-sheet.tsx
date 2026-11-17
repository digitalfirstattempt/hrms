"use client";

import { MAX_PAGE_SIZE, ROLE_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useAssignees, useCreateTask, useUpdateTask, type Assignee, type Task } from "./queries";

/** Create (no `task`) or edit form for a task, in a right-hand sheet. Giving it to someone else notifies them. */
export function TaskFormSheet({
  open,
  onOpenChange,
  task,
  meId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task?: Task;
  meId: string;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{task ? "Edit task" : "Add task"}</SheetTitle>
          <SheetDescription>
            {task ? "Change the task, its due date or who does it." : "Add a to-do for yourself, or give a task to someone in your team. They get a notification."}
          </SheetDescription>
        </SheetHeader>
        {open && <TaskForm key={task?.id ?? "new"} task={task} meId={meId} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function TaskForm({ task, meId, onDone }: { task?: Task; meId: string; onDone: () => void }) {
  const create = useCreateTask();
  const update = useUpdateTask();
  const mutation = task ? update : create;
  const [assigneeId, setAssigneeId] = useState(task?.assignee.id ?? meId);
  const [search, setSearch] = useState("");
  const assignees = useAssignees(search, MAX_PAGE_SIZE);
  const options: Assignee[] = assignees.data?.items ?? [];
  // Keep the current assignee choosable even when a search hides them or they moved team.
  const current = task && !options.some((p) => p.id === task.assignee.id) ? [{ ...task.assignee, designation: null }] : [];
  const choices = [...current, ...options];
  const searchable = search !== "" || (assignees.data !== undefined && assignees.data.total > assignees.data.items.length);
  // A task given to someone the list does not hold still shows the field, so it can be given back (T-1677).
  const onlyMe = !searchable && current.length === 0 && options.length === 1 && options[0]?.id === meId;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const fields = {
      title: text("title"),
      notes: text("notes") || null,
      dueDate: text("dueDate") || null,
      assigneeId,
    };
    const onSuccess = (saved: Task) => {
      toast.success(saved.assignee.id === meId ? "Task saved." : `Task saved. ${saved.assignee.name} has been notified.`);
      onDone();
    };
    if (task) update.mutate({ id: task.id, body: fields }, { onSuccess });
    else create.mutate({ ...fields, kind: "TASK" }, { onSuccess });
  };

  return (
    <Form error={mutation.error} className="flex flex-1 flex-col" onSubmit={onSubmit} aria-describedby={mutation.isError ? "task-error" : undefined}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="title" label="Task" required>
          <Input id="title" name="title" defaultValue={task?.title} autoComplete="off" required maxLength={200} placeholder="Send three CVs to the client" />
        </Field>
        <Field id="notes" label="Notes">
          <Textarea id="notes" name="notes" defaultValue={task?.notes ?? ""} maxLength={2000} rows={3} />
        </Field>
        <Field id="dueDate" label="Due date">
          <Input id="dueDate" name="dueDate" type="date" defaultValue={task?.dueDate ?? ""} />
        </Field>
        {!onlyMe && (
          <Field id="assignee" name="assigneeId" label="Assigned to" required>
            {searchable && (
              <Input
                aria-label="Search people"
                placeholder="Search people by name"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            )}
            <Select value={assigneeId} onValueChange={setAssigneeId}>
              <SelectTrigger id="assignee" className="w-full">
                <SelectValue placeholder={assignees.isPending ? "Loading…" : "Choose someone"} />
              </SelectTrigger>
              <SelectContent>
                {choices.map((person) => (
                  <SelectItem key={person.id} value={person.id}>
                    {person.id === meId ? `${person.name} (you)` : person.name} · {ROLE_LABEL[person.role]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <FormErrorNote id="task-error" />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : task ? "Save changes" : "Add task"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
