"use client";

import { VENDOR_DOC_REQUEST_KIND_LABEL, VENDOR_DOC_REQUEST_KINDS, VENDOR_FILE_NOTE_MAX, VENDOR_FILE_TITLE_MAX, type VendorDocRequestKind } from "@fa/shared";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DOCUMENT_ACCEPT, documentProblem } from "@/lib/document-file";
import type { VendorFileUpload } from "@/lib/vendor-file-form";

/**
 * The inline "Upload document" form of a vendor file (T-2461, D-22461), for staff in the vendor sheet and the vendor in
 * the portal: kind, title, expiry day, note and the file (PDF, JPG or PNG, 2 MB or smaller). The caller runs the upload
 * and passes its `pending` and `error`; the API's field sentences show next to each field.
 */
export function VendorFileUploadForm({
  idPrefix,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  idPrefix: string;
  pending: boolean;
  error: unknown;
  onSubmit: (upload: VendorFileUpload) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<VendorDocRequestKind>("IDENTITY_PROOF");
  const [problem, setProblem] = useState<string | null>(null);
  const id = (field: string) => `${idPrefix}-${field}`;

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    const file = formEl.querySelector<HTMLInputElement>("input[type=file]")?.files?.[0];
    if (!file) {
      setProblem("Choose the document file to upload.");
      return;
    }
    const refused = documentProblem(file);
    setProblem(refused);
    if (refused) return;
    const data = new FormData(formEl);
    onSubmit({
      file,
      kind,
      title: String(data.get("title") ?? "").trim(),
      note: String(data.get("note") ?? "").trim(),
      expiresOn: String(data.get("expiresOn") ?? ""),
    });
  };

  return (
    <Form error={error} onSubmit={submit} aria-label="Upload document" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field id={id("kind")} name="kind" label="Kind" required>
          <Select value={kind} onValueChange={(v) => setKind(VENDOR_DOC_REQUEST_KINDS.find((k) => k === v) ?? "OTHER")}>
            <SelectTrigger id={id("kind")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VENDOR_DOC_REQUEST_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {VENDOR_DOC_REQUEST_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id={id("title")} name="title" label="Title" required>
          <Input id={id("title")} name="title" required maxLength={VENDOR_FILE_TITLE_MAX} placeholder="GST certificate 2026" autoComplete="off" />
        </Field>
      </div>
      <Field id={id("expiresOn")} name="expiresOn" label="Expiry date" hint="Leave empty if it does not expire.">
        <Input id={id("expiresOn")} name="expiresOn" type="date" />
      </Field>
      <Field id={id("note")} name="note" label="Note">
        <Textarea id={id("note")} name="note" rows={2} maxLength={VENDOR_FILE_NOTE_MAX} />
      </Field>
      <Field id={id("file")} name="file" label="File" required hint="PDF, JPG or PNG, 2 MB or smaller.">
        {/* No `required`: the submit checks the file itself and names what is missing. */}
        <Input id={id("file")} name="file" type="file" accept={DOCUMENT_ACCEPT} />
      </Field>
      {problem && <ErrorNote>{problem}</ErrorNote>}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Uploading…" : "Upload"}
        </Button>
      </div>
    </Form>
  );
}
