"use client";

import { BRANCH_MAX, RECORD_SCOPES, RECORD_SCOPE_HINT, RECORD_SCOPE_LABEL, defaultRecordScope, hasRecordScope, type RecordScope } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { mutateThen } from "@/lib/mutate-then";
import { useSetRecordAccess, type Employee } from "./queries";

const DEFAULT = "DEFAULT";

/**
 * How far this Team Lead or Recruiter sees other people's candidates and submissions, and their branch (T-865, F-132, D-591).
 * Shown to the Owner only; the API refuses everyone else and every role that has no record scope.
 */
export function EmployeeRecordAccess({ employee, onSaved }: { employee: Employee; onSaved: (employee: Employee) => void }) {
  const save = useSetRecordAccess();
  const role = hasRecordScope(employee.role) ? employee.role : null;
  const stored = employee.recordScope ?? null;
  const [scope, setScope] = useState<string>(stored ?? DEFAULT);
  const [branch, setBranch] = useState(employee.branch ?? "");
  if (!role) return null;
  const effective: RecordScope = scope === DEFAULT ? defaultRecordScope(role) : (scope as RecordScope);
  const needsBranch = scope === "BRANCH" && branch.trim() === "";
  const unchanged = scope === (stored ?? DEFAULT) && branch.trim() === (employee.branch ?? "");

  return (
    <section aria-labelledby={`record-access-${employee.id}`} className="grid gap-2">
      <h3 id={`record-access-${employee.id}`} className="text-sm font-semibold">
        Record access
      </h3>
      <p className="text-xs text-muted-foreground">Which candidates and submissions {employee.name} can see. Every change is logged.</p>
      <Form
        error={save.error}
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (needsBranch) return;
          // The saved person replaces the one on screen, which mounts this form afresh.
          void mutateThen(
            save,
            { id: employee.id, recordScope: scope === DEFAULT ? null : (scope as RecordScope), branch: branch.trim() === "" ? null : branch.trim() },
            {
              onSuccess: (saved) => {
                toast.success(`Record access saved for ${employee.name}.`);
                onSaved(saved);
              },
            },
          );
        }}
      >
        <Field id="recordScope" label="Visibility" hint={`${RECORD_SCOPE_HINT[effective]}${scope === DEFAULT ? " (the default for their role)" : ""}`}>
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger id="recordScope" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT}>Role default ({RECORD_SCOPE_LABEL[defaultRecordScope(role)]})</SelectItem>
              {RECORD_SCOPES.map((s) => (
                <SelectItem key={s} value={s}>
                  {RECORD_SCOPE_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field
          id="branch"
          label="Branch"
          hint="People with the same branch name see each other's records when their visibility is Branch."
          error={needsBranch ? "Enter the branch to give branch-wide access." : undefined}
        >
          <Input id="branch" name="branch" value={branch} maxLength={BRANCH_MAX} onChange={(event) => setBranch(event.target.value)} placeholder="Pune" autoComplete="off" />
        </Field>
        <FormErrorNote />
        <div>
          <Button type="submit" size="sm" disabled={unchanged || needsBranch || save.isPending}>
            {save.isPending ? "Saving…" : "Save access"}
          </Button>
        </div>
      </Form>
    </section>
  );
}
