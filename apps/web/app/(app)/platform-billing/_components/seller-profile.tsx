"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { gstinField } from "@/lib/contact-fields";
import { useSellerProfile, useUpdateSellerProfile } from "./queries";

type Profile = NonNullable<ReturnType<typeof useSellerProfile>["data"]>;

/**
 * Who the platform bills as on subscription invoices (T-1584, D-816): legal name, GSTIN and address. It is not the company
 * row of Settings, which is the platform agency's details on its own client invoices. Invoices already issued keep what they had.
 */
export function SellerProfile() {
  const { data, error, refetch } = useSellerProfile();
  const [editing, setEditing] = useState(false);
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="h-32" />;
  const set = data.legalName !== null;
  return (
    <Card className="mt-2">
      <CardHeader>
        <CardTitle>Seller details</CardTitle>
        <CardDescription>The name, GSTIN and address printed as the seller on platform invoices. Invoices already issued keep what they had.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          {set ? (
            <>
              <p className="font-medium">{data.legalName}</p>
              <p className="text-muted-foreground">
                GSTIN <span className="font-mono">{data.gstin}</span>
                {data.placeOfSupply ? ` · ${data.placeOfSupply}` : ""}
              </p>
              <p className="text-muted-foreground">{data.address}</p>
              {data.sacCode && <p className="text-muted-foreground">SAC {data.sacCode}</p>}
            </>
          ) : (
            <p className="text-muted-foreground">Not set. Platform invoices can&apos;t be issued until you add the seller details.</p>
          )}
        </div>
        <Button variant="outline" onClick={() => setEditing(true)}>
          <Pencil /> {set ? "Edit" : "Add seller details"}
        </Button>
      </CardContent>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>{editing && <SellerForm profile={data} onDone={() => setEditing(false)} />}</DialogContent>
      </Dialog>
    </Card>
  );
}

function SellerForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const update = useUpdateSellerProfile();
  const [gstinWrong, setGstinWrong] = useState<string | null>(null);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    // The whole profile is replaced on every save, so an unchanged GSTIN goes as stored (T-2441b).
    const { gstin, problem } = gstinField(text("gstin"), profile.gstin);
    setGstinWrong(problem);
    if (problem) return;
    update.mutate(
      { legalName: text("legalName"), gstin, address: text("address"), sacCode: text("sacCode") || null },
      {
        onSuccess: () => {
          toast.success("Seller details saved.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={update.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Seller details</DialogTitle>
        <DialogDescription>Printed as the seller on every new platform invoice. The state of the GSTIN decides CGST and SGST or IGST.</DialogDescription>
      </DialogHeader>
      <Field id="legalName" label="Legal name" required>
        <Input id="legalName" name="legalName" defaultValue={profile.legalName ?? ""} maxLength={120} />
      </Field>
      <Field id="gstin" label="GSTIN" required error={gstinWrong}>
        <Input id="gstin" name="gstin" defaultValue={profile.gstin ?? ""} maxLength={15} className="font-mono" />
      </Field>
      <Field id="address" label="Address" required>
        <Textarea id="address" name="address" defaultValue={profile.address ?? ""} maxLength={300} />
      </Field>
      <Field id="sacCode" label="SAC code">
        <Input id="sacCode" name="sacCode" defaultValue={profile.sacCode ?? ""} maxLength={20} className="font-mono" />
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
