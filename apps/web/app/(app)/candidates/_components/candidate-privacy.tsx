"use client";

import {
  CONSENT_NOTE_MAX,
  CONSENT_PURPOSES,
  CONSENT_PURPOSE_LABEL,
  CONSENT_SOURCES,
  CONSENT_SOURCE_LABEL,
  CONSENT_STATUSES,
  CONSENT_STATUS_LABEL,
  PRIVACY_NOTE_MAX,
  PRIVACY_REQUEST_KINDS,
  PRIVACY_REQUEST_KIND_LABEL,
  PRIVACY_REQUEST_STATUS_LABEL,
  type ConsentPurpose,
  type ConsentSource,
  type ConsentStatus,
  type PrivacyRequestKind,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCandidateConsent, useCandidatePrivacyRequests, useLogPrivacyRequest, useRecordConsent } from "./queries";

const STATUS_TONE: Record<ConsentStatus, Tone> = { GRANTED: "success", WITHDRAWN: "danger" };

/** Consent and data subject requests on one candidate (T-839, F-106): what they agreed to, how we know, and any request to see or erase their data. */
export function CandidatePrivacy({ candidateId, canLog }: { candidateId: string; canLog: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <ConsentPart candidateId={candidateId} canLog={canLog} />
      <RequestsPart candidateId={candidateId} canLog={canLog} />
    </div>
  );
}

function ConsentPart({ candidateId, canLog }: { candidateId: string; canLog: boolean }) {
  const { data, isPending, error } = useCandidateConsent(candidateId);
  return (
    <section aria-labelledby="consent-heading" className="grid gap-3">
      <h3 id="consent-heading" className="text-sm font-medium">
        Consent
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-20" />
      ) : (
        <>
          <ul className="grid gap-2">
            {data.purposes.map((p) => (
              <li key={p.purpose} className="flex flex-wrap items-start justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                <div className="grid min-w-0 gap-0.5">
                  <span>{CONSENT_PURPOSE_LABEL[p.purpose]}</span>
                  <span className="text-xs text-muted-foreground">
                    {p.status && p.source && p.since
                      ? `${CONSENT_SOURCE_LABEL[p.source]} · ${formatDateTimeWithYear(p.since)}${p.recordedBy ? ` · ${p.recordedBy.name}` : ""}`
                      : "Nothing recorded yet."}
                  </span>
                  {p.note && <span className="break-words text-xs">{p.note}</span>}
                </div>
                {p.status && <StatusBadge tone={STATUS_TONE[p.status]}>{CONSENT_STATUS_LABEL[p.status]}</StatusBadge>}
              </li>
            ))}
          </ul>
          {data.erased ? (
            <p className="text-sm text-muted-foreground">This candidate’s data was erased. Nothing more can be recorded.</p>
          ) : (
            canLog && <ConsentForm candidateId={candidateId} />
          )}
        </>
      )}
    </section>
  );
}

function ConsentForm({ candidateId }: { candidateId: string }) {
  const record = useRecordConsent();
  const [purpose, setPurpose] = useState<ConsentPurpose | "">("");
  const [status, setStatus] = useState<ConsentStatus | "">("");
  const [source, setSource] = useState<ConsentSource | "">("");
  const [note, setNote] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!purpose || !status || !source) return;
    record.mutate(
      { id: candidateId, purpose, status, source, note: note || null },
      {
        onSuccess: () => {
          setNote("");
          toast.success("Consent recorded.");
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={record.error} className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="consent-purpose" label="What for" required>
          <Select value={purpose} onValueChange={(v) => setPurpose(v as ConsentPurpose)}>
            <SelectTrigger id="consent-purpose" className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {CONSENT_PURPOSES.map((c) => (
                <SelectItem key={c} value={c}>
                  {CONSENT_PURPOSE_LABEL[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="consent-status" label="Answer" required>
          <Select value={status} onValueChange={(v) => setStatus(v as ConsentStatus)}>
            <SelectTrigger id="consent-status" className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {CONSENT_STATUSES.map((c) => (
                <SelectItem key={c} value={c}>
                  {CONSENT_STATUS_LABEL[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="consent-source" label="How they told you" required>
          <Select value={source} onValueChange={(v) => setSource(v as ConsentSource)}>
            <SelectTrigger id="consent-source" className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {CONSENT_SOURCES.map((c) => (
                <SelectItem key={c} value={c}>
                  {CONSENT_SOURCE_LABEL[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field id="consent-note" label="Note" hint="Optional.">
        <Textarea id="consent-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={CONSENT_NOTE_MAX} rows={2} />
      </Field>
      <FormErrorNote />
      <Button type="submit" size="sm" className="w-fit" disabled={record.isPending || !purpose || !status || !source}>
        {record.isPending ? "Saving…" : "Record consent"}
      </Button>
    </Form>
  );
}

function RequestsPart({ candidateId, canLog }: { candidateId: string; canLog: boolean }) {
  const { data, isPending, error } = useCandidatePrivacyRequests(candidateId);
  const log = useLogPrivacyRequest();
  const [kind, setKind] = useState<PrivacyRequestKind | "">("");
  const [note, setNote] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!kind) return;
    log.mutate(
      { id: candidateId, kind, note: note || null },
      {
        onSuccess: () => {
          setKind("");
          setNote("");
          toast.success("Request logged. The Owner will answer it.");
        },
      },
    );
  };

  return (
    <section aria-labelledby="privacy-requests-heading" className="grid gap-3">
      <h3 id="privacy-requests-heading" className="text-sm font-medium">
        Data requests
      </h3>
      {canLog && (
        <Form onSubmit={onSubmit} error={log.error} className="grid gap-3">
          <Field id="request-kind" label="The candidate asks for" required>
            <Select value={kind} onValueChange={(v) => setKind(v as PrivacyRequestKind)}>
              <SelectTrigger id="request-kind" className="w-full">
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                {PRIVACY_REQUEST_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {PRIVACY_REQUEST_KIND_LABEL[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="request-note" label="Note" hint="Optional. It is answered within 30 days.">
            <Textarea id="request-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={PRIVACY_NOTE_MAX} rows={2} />
          </Field>
          <FormErrorNote />
          <Button type="submit" size="sm" className="w-fit" disabled={log.isPending || !kind}>
            {log.isPending ? "Logging…" : "Log request"}
          </Button>
        </Form>
      )}
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-12" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No requests.</p>
      ) : (
        <ul className="grid gap-2">
          {data.items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border px-3 py-2 text-sm">
              <div className="grid min-w-0 gap-0.5">
                <span>{PRIVACY_REQUEST_KIND_LABEL[r.kind]}</span>
                <span className="text-xs text-muted-foreground">
                  Logged {formatDateTimeWithYear(r.createdAt)} by {r.requestedBy.name}
                  {r.status === "OPEN" ? ` · due ${formatDateTimeWithYear(r.dueAt)}` : ""}
                </span>
                {r.resolutionNote && <span className="break-words text-xs">{r.resolutionNote}</span>}
              </div>
              <StatusBadge tone={r.overdue ? "danger" : r.status === "OPEN" ? "warning" : r.status === "COMPLETED" ? "success" : "neutral"}>
                {r.overdue ? "Overdue" : PRIVACY_REQUEST_STATUS_LABEL[r.status]}
              </StatusBadge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
