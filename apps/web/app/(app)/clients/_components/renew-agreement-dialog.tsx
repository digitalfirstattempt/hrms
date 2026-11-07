"use client";

import { RENEWAL_NOTE_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate } from "@/lib/datetime";
import { AGREEMENT_ACCEPT, agreementProblem } from "../../vendors/_components/format";
import { useRenewAgreement } from "./renewal-queries";

export interface RenewTarget {
  id: string;
  title: string;
  effectiveOn: string;
  expiresOn: string | null;
}

/**
 * Renews an agreement (T-908, D-364): the signed PDF becomes its next version and the new dates are
 * set in the same request. The API checks the new expiry is later than the current one.
 */
export function RenewAgreementDialog({ clientId, agreement, onClose }: { clientId: string; agreement: RenewTarget | null; onClose: () => void }) {
  return (
    <Dialog open={agreement !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{agreement && <RenewForm key={agreement.id} clientId={clientId} agreement={agreement} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function RenewForm({ clientId, agreement, onClose }: { clientId: string; agreement: RenewTarget; onClose: () => void }) {
  const renew = useRenewAgreement(clientId);
  const [fileProblem, setFileProblem] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setFileProblem("Choose the renewed agreement PDF.");
      return;
    }
    const refused = agreementProblem(file);
    setFileProblem(refused);
    if (refused) return;
    const text = (name: string) => String(form.get(name) ?? "").trim();
    renew.mutate(
      { id: agreement.id, file, expiresOn: text("expiresOn"), effectiveOn: text("effectiveOn") || null, note: text("note") || null, alsoMoveClientContractEnd: form.get("alsoMoveClientContractEnd") === "on" },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.title} renewed to ${formatBusinessDate(saved.expiresOn)}.`);
          onClose();
        },
      },
    );
  };

  return (
    <Form error={renew.error} onSubmit={onSubmit} aria-label={`Renew ${agreement.title}`} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <DialogHeader>
        <DialogTitle>Renew {agreement.title}</DialogTitle>
        <DialogDescription>
          The file becomes the next version and the agreement&apos;s dates change. {agreement.expiresOn ? `It now ends on ${formatBusinessDate(agreement.expiresOn)}.` : "It has no end date now."}
        </DialogDescription>
      </DialogHeader>
      <Field id="renew-file" name="file" label="Renewed agreement (PDF, 2 MB or smaller)" required error={fileProblem}>
        <Input id="renew-file" name="file" type="file" accept={AGREEMENT_ACCEPT} required />
      </Field>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field id="renew-expiresOn" name="expiresOn" label="New expiry date" required hint="Must be after the current one.">
          <Input id="renew-expiresOn" name="expiresOn" type="date" required min={agreement.expiresOn ?? undefined} />
        </Field>
        <Field id="renew-effectiveOn" name="effectiveOn" label="New effective date" hint="Leave empty to keep the current one.">
          <Input id="renew-effectiveOn" name="effectiveOn" type="date" />
        </Field>
      </div>
      <Field id="renew-note" name="note" label="Note">
        <Textarea id="renew-note" name="note" maxLength={RENEWAL_NOTE_MAX} rows={2} placeholder="Terms agreed, who signed" />
      </Field>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="alsoMoveClientContractEnd" className="mt-0.5 size-4 accent-primary" />
        <span>
          <span className="block font-medium">Also move the client&apos;s contract end date</span>
          <span className="block text-muted-foreground">Sets the contract end date on the client to the new expiry date, with its own entry in the client&apos;s history.</span>
        </span>
      </label>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={renew.isPending}>
          {renew.isPending ? "Renewing…" : "Renew agreement"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
