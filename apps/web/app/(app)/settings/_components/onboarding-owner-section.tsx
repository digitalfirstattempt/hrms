"use client";

import { ROLE_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useDefaultOnboardingOwner, useDefaultOnboardingOwnerOptions, useSetDefaultOnboardingOwner } from "./onboarding-owner-queries";

const HEADING = "onboarding-owner-heading";

/** The select's value for "no default": each client's Manager is told. */
const NONE = "none";

/**
 * "Onboarding owner" (T-1715, FLOW-036, D-2191): the agency's default person told when a candidate is selected or joins,
 * for a client that names none of its own. Owner only. The API applies it only where that person may see the client.
 */
export function OnboardingOwnerSection() {
  const current = useDefaultOnboardingOwner();
  const options = useDefaultOnboardingOwnerOptions();
  const save = useSetDefaultOnboardingOwner();
  const [picked, setPicked] = useState<string | null>(null);
  const stored = current.data?.owner?.id ?? NONE;
  const value = picked ?? stored;
  const people = (options.data?.items ?? []).map((p) => ({ id: p.id, label: `${p.name} (${ROLE_LABEL[p.role]})` }));
  const storedOwner = current.data?.owner;
  if (storedOwner && !people.some((p) => p.id === storedOwner.id)) people.unshift({ id: storedOwner.id, label: storedOwner.name });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(value === NONE ? null : value, {
      onSuccess: (saved) => {
        setPicked(null);
        toast.success(saved.owner ? `${saved.owner.name} is the default onboarding owner.` : "No default onboarding owner. Each client's Manager is told.");
      },
    });
  };

  return (
    <section aria-labelledby={HEADING} className="grid gap-4">
      <div>
        <h2 id={HEADING} className="text-xl font-semibold tracking-tight">
          Onboarding owner
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Who is told when a candidate is selected or joins, for clients that name no onboarding owner of their own. A Manager or Team Lead is only told for the clients they can see; otherwise the client&apos;s Manager is.
        </p>
      </div>
      {current.error ? (
        <LoadError error={current.error} />
      ) : current.isPending ? (
        <Skeleton className="h-24" />
      ) : (
        <Form error={save.error} className="grid gap-4 rounded-xl border bg-card p-4" onSubmit={onSubmit}>
          <Field id="default-onboarding-owner" name="userId" label="Default onboarding owner">
            <Select value={value} onValueChange={setPicked}>
              <SelectTrigger id="default-onboarding-owner" className="w-full sm:w-80">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>None (each client&apos;s Manager)</SelectItem>
                {people.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <FormErrorNote />
          <div>
            <Button type="submit" disabled={save.isPending || value === stored}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </Form>
      )}
    </section>
  );
}
