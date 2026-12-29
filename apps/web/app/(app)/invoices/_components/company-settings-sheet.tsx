"use client";

import { canEditCompanySettings, type Role } from "@fa/shared";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { gstinField } from "@/lib/contact-fields";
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
      <SheetContent size="sm">
        <SheetHeader>
          <SheetTitle>Company GST details</SheetTitle>
          <SheetDescription>
            {canEdit
              ? "Shown on every invoice. Invoices already raised keep the GSTIN they were raised with."
              : "Your agency's GSTIN and state. Only the Owner can change them."}
          </SheetDescription>
        </SheetHeader>
        {error ? (
          <SheetBody>
            <LoadError error={error} compact />
          </SheetBody>
        ) : isPending ? (
          <SheetBody>
            <p className="text-sm text-muted-foreground">Loading…</p>
          </SheetBody>
        ) : canEdit ? (
          <SettingsForm settings={data} onDone={() => onOpenChange(false)} />
        ) : (
          <SheetBody>
            <DetailList
              items={[
                { label: "GSTIN", value: data.gstin ?? "Not set", mono: true },
                { label: "State", value: data.state ?? "Not set" },
              ]}
            />
          </SheetBody>
        )}
      </SheetContent>
    </Sheet>
  );
}

function SettingsForm({ settings, onDone }: { settings: CompanySettings; onDone: () => void }) {
  const save = useSaveCompanySettings();
  const [gstinWrong, setGstinWrong] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const { gstin, problem } = gstinField(text("gstin"), settings.gstin);
    setGstinWrong(problem);
    if (problem) return;
    save.mutate(
      { gstin, state: text("state") },
      {
        onSuccess: () => {
          toast.success("Company GST details saved.");
          onDone();
        },
      },
    );
  };

  return (
    <Form error={save.error} className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
      <SheetBody className="gap-4">
        <Field id="gstin" label="GSTIN" required error={gstinWrong}>
          <Input id="gstin" name="gstin" required maxLength={15} defaultValue={settings.gstin ?? ""} placeholder="27AAPFU0939F1ZV" autoComplete="off" className="font-mono uppercase" />
        </Field>
        <Field id="state" label="State" required>
          <Input id="state" name="state" required maxLength={80} defaultValue={settings.state ?? ""} placeholder="Maharashtra" autoComplete="off" />
        </Field>
        <FormErrorNote />
        <p className="text-sm text-muted-foreground">
          The legal name, address, bank details, HSN/SAC code and the invoice footer are in{" "}
          <Link href="/settings?section=company" className="font-medium text-primary underline-offset-4 hover:underline">
            Settings
          </Link>
          .
        </p>
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
