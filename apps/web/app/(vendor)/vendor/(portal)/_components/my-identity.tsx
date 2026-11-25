"use client";

import { registrationIdentityFor } from "@fa/shared";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { IdentityNumberFields, identityValuesFrom } from "@/components/patterns/identity-number-fields";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usePortalIdentity, useUpdatePortalIdentity, type PortalIdentity } from "./queries";

const NOT_ADDED = <span className="text-muted-foreground">Not added</span>;

/**
 * "Your details" (T-2340, D-22340): the vendor's own identity, tax and bank details for its type. The numbers arrive
 * masked (last 4) and are never shown in clear; a new number replaces the stored one, an empty input keeps it. Edit only
 * while the API says `editable` (before Submit for approval, or while a correction is asked); otherwise its reason.
 */
export function MyIdentity() {
  const { data, error, isPending } = usePortalIdentity();
  const [editing, setEditing] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your details</CardTitle>
        <CardDescription>Your identity, tax and bank details. Numbers are stored encrypted and shown only as their last 4 characters.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : editing && data.editable ? (
          <IdentityForm identity={data} onDone={() => setEditing(false)} />
        ) : (
          <>
            <IdentityList identity={data} />
            {data.editable ? (
              <div>
                <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
                  <Pencil aria-hidden /> Edit details
                </Button>
              </div>
            ) : (
              data.lockedReason && (
                <ErrorNote tone="warning" variant="plain" size="xs">
                  {data.lockedReason}
                </ErrorNote>
              )
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function IdentityList({ identity }: { identity: PortalIdentity }) {
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {registrationIdentityFor(identity.vendorType).map((item) => {
        const value = identity[item.key];
        return (
          <div key={item.key} className="grid gap-1">
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className={item.secret ? "font-mono" : undefined}>{value ?? NOT_ADDED}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function IdentityForm({ identity, onDone }: { identity: PortalIdentity; onDone: () => void }) {
  const update = useUpdatePortalIdentity();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = identityValuesFrom((name) => String(form.get(name) ?? ""), identity.vendorType);
    if (Object.keys(body).length === 0) {
      onDone();
      return;
    }
    update.mutate(body, {
      onSuccess: () => {
        toast.success("Details saved.");
        onDone();
      },
    });
  };
  return (
    <Form error={update.error} onSubmit={onSubmit} aria-label="Your details" className="grid gap-4">
      <p className="text-xs text-muted-foreground">Leave a number empty to keep the one saved.</p>
      <IdentityNumberFields vendorType={identity.vendorType} idPrefix="my-identity" stored={identity} disabled={update.isPending} />
      <FormErrorNote />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save details"}
        </Button>
        <Button type="button" variant="outline" disabled={update.isPending} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}
