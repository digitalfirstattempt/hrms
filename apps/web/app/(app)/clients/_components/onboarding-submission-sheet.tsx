"use client";

import {
  CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL,
  MAX_PAGE_SIZE,
  clientOnboardingCode,
  isOwner,
} from "@fa/shared";
import { Check, Download, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";
import { saveBlob } from "@/lib/save-blob";
import { clientCode } from "@/lib/codes";
import { useCurrentUser } from "@/lib/session";
import { OnboardingStatusBadge } from "./onboarding-status-badge";
import { useApproveOnboarding, useDownloadOnboardingDocument, useOnboardingSubmission, useRejectOnboarding, type OnboardingSubmission } from "./onboarding-queries";
import { useManagerOptions } from "./queries";

const REASON_MAX = 500;

/** One submission (T-830, D-324): what the client sent, its documents, and the decision. The API enforces scope and roles. */
export function OnboardingSubmissionSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent size="lg">{id && <Detail key={id} id={id} />}</SheetContent>
    </Sheet>
  );
}

function Detail({ id }: { id: string }) {
  const { data, isPending, error } = useOnboardingSubmission(id);
  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Onboarding submission</SheetTitle>
          <SheetDescription className="sr-only">The submission could not be loaded.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <LoadError error={error} />
        </SheetBody>
      </>
    );
  }
  if (isPending) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Onboarding submission</SheetTitle>
          <SheetDescription className="sr-only">Loading the submission.</SheetDescription>
          <Skeleton className="h-6 w-48" />
        </SheetHeader>
        <SheetBody className="gap-3">
          <Skeleton className="h-8" />
          <Skeleton className="h-32" />
        </SheetBody>
      </>
    );
  }
  return <Body submission={data} />;
}

function Body({ submission }: { submission: OnboardingSubmission }) {
  const me = useCurrentUser();
  const download = useDownloadOnboardingDocument();
  const pending = submission.status === "PENDING";

  return (
    <>
      <SheetHeader>
        <SheetTitle>{submission.companyName}</SheetTitle>
        <SheetDescription>
          <span className="font-mono">{clientOnboardingCode(submission.code)}</span> · sent {formatDateTimeWithYear(submission.submittedAt)}
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        <div className="flex flex-wrap items-center gap-2">
          <OnboardingStatusBadge status={submission.status} />
          {submission.decidedBy && submission.decidedAt && (
            <span className="text-xs text-muted-foreground">
              {submission.decidedBy.name} · {formatDateTimeWithYear(submission.decidedAt)}
            </span>
          )}
        </div>
        {submission.status === "REJECTED" && submission.rejectionReason && <p className="break-words whitespace-pre-line text-sm">{submission.rejectionReason}</p>}
        {submission.status === "APPROVED" && (
          <p className="text-sm">
            Added as a client.{" "}
            <Link className="font-medium text-primary underline-offset-4 hover:underline" href={`/clients?open=${submission.clientId ?? ""}`}>
              Open the client
            </Link>
          </p>
        )}

        <DetailList
          title="Company"
          className="rounded-lg border p-4"
          items={[
            { label: "Industry", value: submission.industry },
            { label: "GSTIN", value: submission.gstin, mono: true },
            { label: "City", value: submission.city },
            { label: "State", value: submission.state },
            { label: "Address", value: submission.address, wide: true },
          ]}
        />

        <section aria-labelledby="onb-contacts" className="grid gap-2">
          <h3 id="onb-contacts" className="text-overline text-muted-foreground uppercase">
            Contacts
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {submission.contacts.map((c) => (
              <li key={c.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-sm">
                <span className="font-medium">
                  {c.name}
                  {c.isPrimary && <span className="ml-2 text-xs font-normal text-muted-foreground">Main contact</span>}
                </span>
                {c.designation && <span className="text-xs text-muted-foreground">{c.designation}</span>}
                {c.email && <span className="break-all text-xs">{c.email}</span>}
                {c.phone && <span className="text-xs">{c.phone}</span>}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="onb-documents" className="grid gap-2">
          <h3 id="onb-documents" className="text-overline text-muted-foreground uppercase">
            Documents
          </h3>
          {submission.documents.length === 0 ? (
            <p className="text-sm text-muted-foreground">No documents yet.</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {submission.documents.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{d.fileName}</span>
                    <span className="block text-xs text-muted-foreground">
                      {CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL[d.kind]} · {formatFileSize(d.sizeBytes)}
                    </span>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`Download ${d.fileName}`}
                    disabled={download.isPending}
                    onClick={() =>
                      download.mutate({ submissionId: submission.id, documentId: d.id }, { onSuccess: (blob) => saveBlob(blob, d.fileName), onError: (e) => toast.error(errorMessage(e)) })
                    }
                  >
                    <Download />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {pending && submission.matches.length > 0 && <Matches matches={submission.matches} truncated={submission.matchesTruncated} />}

        {pending && <Decision submission={submission} meIsOwner={isOwner(me.role)} />}
      </SheetBody>
    </>
  );
}

const MATCH_FIELD_LABEL: Record<OnboardingSubmission["matches"][number]["matchedOn"][number], string> = { GSTIN: "same GSTIN", NAME: "same company name" };

/**
 * A warning, never a block (T-830e, D-580): clients you can see that share this company's GSTIN or name, so staff
 * look before adding a duplicate. The API only lists clients in the caller's scope.
 */
function Matches({ matches, truncated }: { matches: OnboardingSubmission["matches"]; truncated: boolean }) {
  return (
    <section aria-labelledby="onb-matches" className="grid gap-2 rounded-md bg-warning-soft px-3 py-2">
      <h3 id="onb-matches" className="flex items-center gap-2 text-sm font-medium text-warning">
        <TriangleAlert className="size-4 shrink-0" aria-hidden /> May already be a client
      </h3>
      <p className="text-xs text-foreground">
        {matches.length === 1 ? "This client has" : "These clients have"} the same GSTIN or company name. Check before you approve; you can still approve.
      </p>
      <ul className="grid gap-1.5">
        {matches.map((m) => (
          <li key={m.id} className="grid gap-0.5 text-sm">
            <span className="flex flex-wrap items-center gap-x-2">
              <Link className="font-medium text-primary underline-offset-4 hover:underline" href={`/clients?open=${m.id}`}>
                {m.name}
              </Link>
              <span className="font-mono text-xs text-muted-foreground">{clientCode(m.code)}</span>
              {m.archived && <Badge variant="outline">Archived</Badge>}
            </span>
            <span className="text-xs text-muted-foreground">
              {m.matchedOn.map((f) => MATCH_FIELD_LABEL[f]).join(" and ")}
              {m.gstin && <> · <span className="font-mono">{m.gstin}</span></>}
            </span>
          </li>
        ))}
      </ul>
      {truncated && <p className="text-xs text-muted-foreground">and possibly more clients with the same details.</p>}
    </section>
  );
}

/** Approve (the Owner may pick the Manager who runs the new client) or reject with a reason. */
function Decision({ submission, meIsOwner }: { submission: OnboardingSubmission; meIsOwner: boolean }) {
  const approve = useApproveOnboarding(submission.id);
  const reject = useRejectOnboarding(submission.id);
  const managers = useManagerOptions(meIsOwner);
  const [rejecting, setRejecting] = useState(false);
  const [managerId, setManagerId] = useState("");
  const [copyAgreement, setCopyAgreement] = useState(false);
  const hasAgreementPdf = submission.documents.some((d) => d.kind === "AGREEMENT" && d.mimeType === "application/pdf");

  const onApprove = () =>
    approve.mutate({ managerId: managerId || undefined, copyAgreement: hasAgreementPdf && copyAgreement ? true : undefined });

  const onReject = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    reject.mutate(reason);
  };

  return (
    <section aria-labelledby="onb-decision" className="grid gap-3">
      <h3 id="onb-decision" className="text-overline text-muted-foreground uppercase">
        Decision
      </h3>
      {!rejecting && (
        <>
          {meIsOwner && (
            <Field id="onb-manager" label="Who runs this client" hint="Leave it on yourself, or choose a manager.">
              <Select value={managerId || "me"} onValueChange={(v) => setManagerId(v === "me" ? "" : v)}>
                <SelectTrigger id="onb-manager" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="me">Me</SelectItem>
                  {managers.data?.items.slice(0, MAX_PAGE_SIZE).map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          {hasAgreementPdf && (
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={copyAgreement} onChange={(e) => setCopyAgreement(e.target.checked)} />
              <span>
                Copy the agreement PDF into the client&apos;s agreements
                <span className="block text-xs text-muted-foreground">Adds a draft agreement with the PDF as version 1. The submission keeps its copy.</span>
              </span>
            </label>
          )}
          <p className="text-xs text-muted-foreground">Approving adds the client with these contacts, the city as its first location and any GST certificate as its certificate.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={approve.isPending} onClick={onApprove}>
              <Check /> {approve.isPending ? "Approving…" : "Approve and add client"}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setRejecting(true)}>
              <X /> Reject
            </Button>
          </div>
          {approve.error && <ErrorNote variant="plain" size="xs">{errorMessage(approve.error)}</ErrorNote>}
        </>
      )}
      {rejecting && (
        <Form error={reject.error} onSubmit={onReject} aria-label="Reject submission" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
          <Field id="reason" label="Reason for rejection" required>
            <Textarea id="reason" name="reason" autoFocus required maxLength={REASON_MAX} rows={3} />
          </Field>
          <FormErrorNote />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={reject.isPending}>
              {reject.isPending ? "Saving…" : "Reject"}
            </Button>
          </div>
        </Form>
      )}
    </section>
  );
}
