"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import {
  ACCENT_COLOR_PATTERN,
  canEditAgencyBranding,
  FOOTER_NOTE_MAX,
  LOGO_MAX_BYTES,
  LOGO_MAX_DIMENSION,
  TAGLINE_MAX,
  TEMPLATE_BODY_MAX,
  TEMPLATE_SUBJECT_MAX,
} from "@fa/shared";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCurrentUser } from "@/lib/session";
import { errorMessage } from "@/lib/api/errors";
import { formatFileSize } from "@/lib/file-size";
import {
  useAgencyBranding,
  useAgencyLogo,
  useNotificationTemplates,
  useRemoveAgencyLogo,
  useResetNotificationTemplate,
  useSaveAgencyBranding,
  useSaveNotificationTemplate,
  useUploadAgencyLogo,
  type AgencyBranding,
  type NotificationTemplate,
} from "./branding-queries";

/**
 * "Agency branding" (T-827, F-094, D-690 to D-692): the logo, accent colour, tagline and footer line
 * the agency's invoice PDFs print, and the wording of the mails it sends. Everything is the caller's own agency's;
 * the PDF takes the look at the time it is made, so a change here also changes how earlier invoices print.
 * The Owner edits; Accounts reads it without upload, save or reset buttons (T-1532; the API enforces the write).
 */
export function BrandingSection() {
  const { data, error, isPending, refetch } = useAgencyBranding();
  const { role } = useCurrentUser();
  const canEdit = canEditAgencyBranding(role);
  return (
    <section aria-labelledby="branding-heading" className="grid gap-4">
      <div>
        <h2 id="branding-heading" className="text-xl font-semibold tracking-tight">
          Agency branding
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Your logo and colour on invoice PDFs, and your own wording for the mails that carry them. Invoices are printed with the branding you have when they are downloaded or sent, so a change also shows on invoices raised earlier.
        </p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <>
          <LogoCard branding={data} canEdit={canEdit} />
          <LookForm key={data.updatedAt ?? "new"} branding={data} canEdit={canEdit} />
          <TemplatesCard agencyName={data.agencyName} canEdit={canEdit} />
        </>
      )}
    </section>
  );
}

function LogoCard({ branding, canEdit }: { branding: AgencyBranding; canEdit: boolean }) {
  const upload = useUploadAgencyLogo();
  const remove = useRemoveAgencyLogo();
  const input = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { logo } = branding;

  const onPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setProblem(null);
    if (file.size > LOGO_MAX_BYTES) {
      setProblem(`The logo must be ${LOGO_MAX_BYTES / 1024} KB or smaller.`);
      return;
    }
    upload.mutate(file, {
      onSuccess: () => toast.success("Logo saved."),
      onError: (error) => setProblem(errorMessage(error)),
    });
  };

  return (
    <div className="grid gap-4 rounded-xl border bg-card p-4">
      <h3 className="text-base font-semibold">Logo</h3>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-24 w-48 items-center justify-center rounded-lg border bg-white p-2">
          {logo ? <LogoImage version={branding.updatedAt} alt={`${branding.agencyName} logo`} width={logo.width} height={logo.height} /> : <span className="text-sm text-muted-foreground">No logo yet</span>}
        </div>
        <div className="grid gap-1 text-sm">
          {logo ? (
            <>
              <span className="font-medium">{logo.fileName}</span>
              <span className="text-muted-foreground">
                {logo.width} × {logo.height} pixels, {formatFileSize(logo.sizeBytes)}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">Printed above the heading of every invoice.</span>
          )}
        </div>
      </div>
      {canEdit ? (
      <p className="text-xs text-muted-foreground">
        A PNG or JPEG, at most {LOGO_MAX_BYTES / 1024} KB and {LOGO_MAX_DIMENSION} pixels wide or tall. A wide logo on a white or transparent background prints best.
      </p>
      ) : null}
      {problem ? <ErrorNote>{problem}</ErrorNote> : null}
      {canEdit ? <input ref={input} type="file" accept="image/png,image/jpeg" className="sr-only" aria-label="Logo file" onChange={onPick} tabIndex={-1} /> : null}
      {canEdit ? (
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={upload.isPending} onClick={() => input.current?.click()}>
          {upload.isPending ? "Uploading…" : logo ? "Replace logo" : "Upload logo"}
        </Button>
        {logo ? (
          <Button type="button" variant="outline" onClick={() => setConfirming(true)}>
            Remove logo
          </Button>
        ) : null}
      </div>
      ) : null}
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Remove the logo?"
        description="Invoices print without a logo from now on, including ones raised earlier. You can upload it again at any time."
        confirmLabel="Remove logo"
        pendingLabel="Removing…"
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              setConfirming(false);
              toast.success("Logo removed.");
            },
            onError: (error) => {
              setConfirming(false);
              setProblem(errorMessage(error));
            },
          })
        }
      />
    </div>
  );
}

/** The stored logo, fetched with the session and shown from its data URL. */
function LogoImage({ version, alt, width, height }: { version: string | null; alt: string; width: number; height: number }) {
  const { data } = useAgencyLogo(version, true);
  return data ? <Image src={data} alt={alt} width={width} height={height} unoptimized className="max-h-full max-w-full object-contain" /> : <Skeleton className="h-full w-full" />;
}

/** The colour, tagline and footer line of the invoice. */
function LookForm({ branding, canEdit }: { branding: AgencyBranding; canEdit: boolean }) {
  const save = useSaveAgencyBranding();
  const [color, setColor] = useState(branding.accentColor ?? "");
  const validColor = ACCENT_COLOR_PATTERN.test(color);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    save.mutate(
      { accentColor: text("accentColor").toUpperCase(), tagline: text("tagline"), footerNote: text("footerNote") },
      { onSuccess: () => toast.success("Invoice look saved.") },
    );
  };

  return (
    <Form error={save.error} onSubmit={onSubmit} className="grid gap-4 rounded-xl border bg-card p-4">
      <h3 className="text-base font-semibold">Invoice look</h3>
      <fieldset disabled={!canEdit} className="grid min-w-0 gap-4 border-0 p-0">
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field id="accentColor" label="Heading colour" hint="The colour of “TAX INVOICE” and the invoice number. Empty prints black.">
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Colour picker"
              className="h-9 w-12 shrink-0 cursor-pointer rounded-md border bg-transparent p-1"
              value={validColor ? color : "#000000"}
              onChange={(event) => setColor(event.target.value.toUpperCase())}
            />
            <Input id="accentColor" name="accentColor" maxLength={7} value={color} onChange={(event) => setColor(event.target.value)} placeholder="#1F4E79" autoComplete="off" className="font-mono uppercase" />
          </div>
        </Field>
        <Field id="tagline" label="Tagline" hint="One line under the heading. Optional.">
          <Input id="tagline" name="tagline" maxLength={TAGLINE_MAX} defaultValue={branding.tagline ?? ""} autoComplete="off" />
        </Field>
      </div>
      <Field id="footerNote" label="Footer line" hint="Printed at the foot of every page, such as your website and phone. Optional.">
        <Input id="footerNote" name="footerNote" maxLength={FOOTER_NOTE_MAX} defaultValue={branding.footerNote ?? ""} autoComplete="off" />
      </Field>
      </fieldset>
      <FormErrorNote />
      {canEdit ? (
      <div className="flex justify-end">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save invoice look"}
        </Button>
      </div>
      ) : null}
    </Form>
  );
}

function TemplatesCard({ agencyName, canEdit }: { agencyName: string; canEdit: boolean }) {
  const { data, error, isPending, refetch } = useNotificationTemplates();
  return (
    <div className="grid gap-4 rounded-xl border bg-card p-4">
      <div>
        <h3 className="text-base font-semibold">Mail wording</h3>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Words in double braces are filled in when the mail is sent. Mails are signed with your agency name, {agencyName}.
        </p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : (
        data.items.map((template) => <TemplateForm key={`${template.key}-${template.updatedAt ?? "default"}`} template={template} canEdit={canEdit} />)
      )}
    </div>
  );
}

function TemplateForm({ template, canEdit }: { template: NotificationTemplate; canEdit: boolean }) {
  const save = useSaveNotificationTemplate();
  const reset = useResetNotificationTemplate();
  const id = template.key.toLowerCase();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate(
      { key: template.key, body: { subject: String(form.get("subject") ?? "").trim(), body: String(form.get("body") ?? "").trim() } },
      { onSuccess: () => toast.success(`${template.label} saved.`) },
    );
  };

  return (
    <Form error={save.error ?? reset.error} onSubmit={onSubmit} className="grid gap-3 rounded-lg border p-4" aria-labelledby={`${id}-title`}>
      <div>
        <h4 id={`${id}-title`} className="font-medium">
          {template.label} {template.isDefault ? <span className="ml-1 text-xs font-normal text-muted-foreground">Shipped wording</span> : null}
        </h4>
        <p className="text-sm text-muted-foreground">{template.purpose}</p>
      </div>
      <fieldset disabled={!canEdit} className="grid min-w-0 gap-3 border-0 p-0">
      <Field id={`${id}-subject`} name="subject" label="Subject" required>
        <Input id={`${id}-subject`} name="subject" required maxLength={TEMPLATE_SUBJECT_MAX} defaultValue={template.subject} autoComplete="off" />
      </Field>
      <Field id={`${id}-body`} name="body" label="Message" required hint={`You can use: ${template.placeholders.map((p) => `{{${p.name}}}`).join(", ")}`}>
        <Textarea id={`${id}-body`} name="body" required maxLength={TEMPLATE_BODY_MAX} rows={8} defaultValue={template.body} autoComplete="off" />
      </Field>
      </fieldset>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Preview with sample values</summary>
        <div className="mt-2 grid gap-1 rounded-md bg-muted p-3">
          <p className="font-medium">{template.previewSubject}</p>
          <p className="whitespace-pre-wrap">{template.previewBody}</p>
        </div>
      </details>
      <FormErrorNote />
      {canEdit ? (
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={template.isDefault || reset.isPending}
          onClick={() => reset.mutate(template.key, { onSuccess: () => toast.success("Back to the shipped wording.") })}
        >
          {reset.isPending ? "Resetting…" : "Reset to shipped wording"}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save wording"}
        </Button>
      </div>
      ) : null}
    </Form>
  );
}
