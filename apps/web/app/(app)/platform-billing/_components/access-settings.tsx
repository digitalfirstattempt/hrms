"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { AGENCY_GRACE_DAYS_MAX, AGENCY_RESTRICTED_DAYS_MAX } from "@fa/shared";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccessSettings, useUpdateAccessSettings } from "./queries";

type Settings = NonNullable<ReturnType<typeof useAccessSettings>["data"]>;

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** A form field as a number; blank or non-numeric becomes NaN so the API answers with its own sentence. */
const wholeNumber = (form: FormData, key: string) => {
  const text = String(form.get(key) ?? "").trim();
  return text === "" ? Number.NaN : Number(text);
};

/**
 * How long an agency keeps full access after its plan lapses (grace), then read-only access before it is suspended
 * (T-1591, D-823). Applies to every agency; the Subscription page and the lapse mail read the same numbers.
 */
export function AccessSettings() {
  const { data, error, refetch } = useAccessSettings();
  const [editing, setEditing] = useState(false);
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="mt-4 h-28" />;
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>Lapse periods</CardTitle>
        <CardDescription>After a plan or trial ends, an agency keeps full access for the grace period, then is read only, then suspended.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p>
            <span className="font-medium">Grace period:</span> {days(data.graceDays)}
          </p>
          <p>
            <span className="font-medium">Read only:</span> {days(data.restrictedDays)}
          </p>
          {!data.custom && <p className="text-muted-foreground">Shipped defaults.</p>}
        </div>
        <Button variant="outline" onClick={() => setEditing(true)}>
          <Pencil /> Edit
        </Button>
      </CardContent>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>{editing && <AccessForm settings={data} onDone={() => setEditing(false)} />}</DialogContent>
      </Dialog>
    </Card>
  );
}

function AccessForm({ settings, onDone }: { settings: Settings; onDone: () => void }) {
  const update = useUpdateAccessSettings();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    update.mutate(
      { graceDays: wholeNumber(form, "graceDays"), restrictedDays: wholeNumber(form, "restrictedDays") },
      {
        onSuccess: () => {
          toast.success("Lapse periods saved.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={update.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Lapse periods</DialogTitle>
        <DialogDescription>Applies to every agency at once. Use 0 to skip a period.</DialogDescription>
      </DialogHeader>
      <Field id="graceDays" label="Grace period (days)" required>
        <Input id="graceDays" name="graceDays" type="number" inputMode="numeric" min={0} max={AGENCY_GRACE_DAYS_MAX} step={1} defaultValue={settings.graceDays} />
      </Field>
      <Field id="restrictedDays" label="Read-only period (days)" required>
        <Input id="restrictedDays" name="restrictedDays" type="number" inputMode="numeric" min={0} max={AGENCY_RESTRICTED_DAYS_MAX} step={1} defaultValue={settings.restrictedDays} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
