"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { isMonth } from "@fa/shared";
import { formatBusinessDate, formatMonth } from "@/lib/datetime";
import { useCreateTimesheet, useTimesheetDeployments } from "./queries";

/** Starts the month's timesheet for a deployment. A 409 means it exists already; a 400 that the deployment does not run that month. */
export function NewTimesheetSheet({ open, month, onOpenChange, onCreated }: { open: boolean; month: string; onOpenChange: (open: boolean) => void; onCreated: (id: string) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>{open && <NewTimesheet initialMonth={month} onDone={() => onOpenChange(false)} onCreated={onCreated} />}</SheetContent>
    </Sheet>
  );
}

function NewTimesheet({ initialMonth, onDone, onCreated }: { initialMonth: string; onDone: () => void; onCreated: (id: string) => void }) {
  const create = useCreateTimesheet();
  const search = useSettledSearch();
  const deployments = useTimesheetDeployments(search.q);
  const [deployment, setDeployment] = useState<PickerOption | null>(null);
  const [month, setMonth] = useState(initialMonth);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!deployment || !isMonth(month)) return;
    create.mutate(
      { deploymentId: deployment.id, month },
      {
        onSuccess: (sheet) => {
          toast.success(`Timesheet for ${deployment.title}, ${formatMonth(month)} started.`);
          onCreated(sheet.id);
          onDone();
        },
      },
    );
  };

  return (
    <>
      <SheetHeader>
        <SheetTitle>New timesheet</SheetTitle>
        <SheetDescription>One timesheet per deployed employee per month. Record the days next.</SheetDescription>
      </SheetHeader>
      <Form error={create.error} onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
        <SheetBody className="gap-4">
          <OptionPicker
            id="deploymentId"
            label="Deployment"
            placeholder="Search by employee, site or department"
            selected={deployment}
            onSelect={setDeployment}
            typed={search.typed}
            onType={search.setTyped}
            loadError={deployments.error}
            isPending={deployments.isPending}
            options={deployments.data?.items.map((d) => ({
              id: d.id,
              title: d.employee.name,
              detail: `${d.client.name} · ${d.site} · from ${formatBusinessDate(d.startsOn)}${d.endsOn ? ` to ${formatBusinessDate(d.endsOn)}` : ""}`,
            }))}
            emptyHint="No deployment matches."
          />
          <Field id="month" label="Month" required>
            <Input id="month" name="month" type="month" required value={month} onChange={(event) => setMonth(event.target.value)} />
          </Field>
          <FormErrorNote />
        </SheetBody>
        <SheetFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={!deployment || !isMonth(month) || create.isPending}>
            {create.isPending ? "Starting…" : "Start timesheet"}
          </Button>
        </SheetFooter>
      </Form>
    </>
  );
}
