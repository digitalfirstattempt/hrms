"use client";

import { canEditCompanySettings, type Role } from "@fa/shared";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { errorMessage } from "@/lib/api/errors";
import { useCompanySettings, useSaveCompanySettings, type CompanySettings } from "./queries";

/**
 * First Attempt's own GSTIN and state (T-501, D-038). Invoices copy the GSTIN when they are raised and
 * compare its first two digits (the state code) with the client's to choose CGST + SGST or IGST. The Owner
 * edits it; Accounts only reads it. The API checks both.
 */
export function CompanySettingsSheet({ open, onOpenChange, role }: { open: boolean; onOpenChange: (open: boolean) => void; role: Role }) {
  const { data, isPending, error } = useCompanySettings(open);
  const canEdit = canEditCompanySettings(role);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Company GST details</SheetTitle>
          <SheetDescription>
            {canEdit
              ? "Shown on every invoice. Invoices already raised keep the GSTIN they were raised with."
              : "First Attempt's GSTIN and state. Only the Owner can change them."}
          </SheetDescription>
        </SheetHeader>
        {error ? (
          <p role="alert" className="mx-4 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(error)}
          </p>
        ) : isPending ? (
          <p className="px-4 text-sm text-muted-foreground">Loading…</p>
        ) : canEdit ? (
          <SettingsForm settings={data} onDone={() => onOpenChange(false)} />
        ) : (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 px-4 text-sm">
            <dt className="text-muted-foreground">GSTIN</dt>
            <dd className="font-mono">{data.gstin ?? "Not set"}</dd>
            <dt className="text-muted-foreground">State</dt>
            <dd>{data.state ?? "Not set"}</dd>
          </dl>
        )}
      </SheetContent>
    </Sheet>
  );
}

function SettingsForm({ settings, onDone }: { settings: CompanySettings; onDone: () => void }) {
  const save = useSaveCompanySettings();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    save.mutate(
      { gstin: text("gstin").toUpperCase(), state: text("state") },
      {
        onSuccess: () => {
          toast.success("Company GST details saved.");
          onDone();
        },
      },
    );
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="gstin" label="GSTIN" required>
          <Input id="gstin" name="gstin" required maxLength={15} defaultValue={settings.gstin ?? ""} placeholder="27AAPFU0939F1ZV" autoComplete="off" className="font-mono uppercase" />
        </Field>
        <Field id="state" label="State" required>
          <Input id="state" name="state" required maxLength={80} defaultValue={settings.state ?? ""} placeholder="Maharashtra" autoComplete="off" />
        </Field>
        {save.isError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(save.error)}
          </p>
        )}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </SheetFooter>
    </form>
  );
}
