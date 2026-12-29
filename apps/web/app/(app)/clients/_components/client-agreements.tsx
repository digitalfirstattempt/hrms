"use client";

import { AGREEMENT_SERVICE_TYPE_LABEL, CLIENT_AGREEMENT_KIND_LABEL, CLIENT_AGREEMENT_STATUS_LABEL, CLIENT_COMMERCIAL_MODEL_LABEL } from "@fa/shared";
import { Archive, ChevronDown, ChevronRight, Download, FileText, Pencil, Plus, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay, formatDateTime } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";
import { useClampPage } from "@/lib/pagination";
import { basisPointsToPercentInput, formatPaise } from "@/lib/money";
import { saveBlob } from "@/lib/save-blob";
import { useCan } from "@/lib/permissions";
import { AGREEMENT_ACCEPT, agreementProblem } from "../../vendors/_components/format";
import { AgreementForm } from "./agreement-form";
import { AgreementRenewalActions } from "./agreement-renewal-actions";
import { RenewalStatusBadge } from "./renewal-status-badge";
import {
  useAgreementVersions,
  useArchiveAgreement,
  useClientAgreements,
  useDownloadAgreementVersion,
  useUploadAgreementVersion,
  type ClientAgreement,
} from "./agreement-queries";

/** The fee of an agreement in words; empty when nothing is set (the API sends no fee to a role that may not see it). */
function feeText(a: ClientAgreement): string {
  const parts: string[] = [];
  if (a.feePaise !== null) parts.push(formatPaise(a.feePaise));
  if (a.feeBasisPoints !== null) parts.push(`${basisPointsToPercentInput(a.feeBasisPoints)}%`);
  if (a.minFeePaise !== null) parts.push(`minimum ${formatPaise(a.minFeePaise)}`);
  return parts.join(", ");
}

/** "Expires in 5 days" / "Expired 3 days ago" / null, from the API's derived expiry (D-226). */
function expiryLabel(expiry: ClientAgreement["expiry"]): string | null {
  const days = expiry.daysLeft;
  if (days === null) return null;
  if (days < 0) return days === -1 ? "Expired yesterday" : `Expired ${-days} days ago`;
  if (days === 0) return "Expires today";
  return days === 1 ? "Expires tomorrow" : `Expires in ${days} days`;
}

/**
 * A client's agreements (T-832, F-099, D-225 to D-227), in the client sheet: MSA and addenda with
 * dates, a status, a soft expiry warning and versioned PDF files. Anyone who opens the client sees
 * and downloads; add, edit, archive and upload a new version when `canWrite`.
 */
export function ClientAgreements({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const canAdd = useCan("client_agreements", "create") && canWrite;
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<ClientAgreement | "new" | null>(null);
  const [archiving, setArchiving] = useState<ClientAgreement | null>(null);
  const { data, isPending, error } = useClientAgreements(clientId, page);
  useClampPage(data, setPage);
  const archive = useArchiveAgreement(clientId);

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: (saved) => {
        toast.success(`${saved.title} archived.`);
        setArchiving(null);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <section aria-labelledby="client-agreements" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="client-agreements" className="text-overline text-muted-foreground uppercase">
          Agreements
        </h3>
        {canAdd && editing !== "new" && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")}>
            <Plus /> Add agreement
          </Button>
        )}
      </div>
      {editing === "new" && <AgreementForm clientId={clientId} agreement={null} onDone={() => setEditing(null)} />}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {canAdd ? "No agreements yet. Add the MSA, then its addenda." : "No agreements yet."}
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((agreement) =>
              editing !== "new" && editing?.id === agreement.id ? (
                <li key={agreement.id}>
                  <AgreementForm clientId={clientId} agreement={agreement} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <AgreementRow key={agreement.id} clientId={clientId} agreement={agreement} canWrite={canWrite} onEdit={() => setEditing(agreement)} onArchive={() => setArchiving(agreement)} />
              ),
            )}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={archiving ? `Archive ${archiving.title}?` : "Archive this agreement?"}
        description="It leaves this client's agreements and can no longer be edited. Its files stay."
        confirmLabel="Archive agreement"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}

function AgreementRow({
  clientId,
  agreement,
  canWrite,
  onEdit,
  onArchive,
}: {
  clientId: string;
  agreement: ClientAgreement;
  canWrite: boolean;
  onEdit: () => void;
  onArchive: () => void;
}) {
  const canEdit = useCan("client_agreements", "edit") && canWrite;
  const canArchive = useCan("client_agreements", "delete") && canWrite;
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [versionPage, setVersionPage] = useState(1);
  const upload = useUploadAgreementVersion(clientId);
  const download = useDownloadAgreementVersion(clientId);
  const versions = useAgreementVersions(clientId, agreement.id, versionPage, open);
  const { currentVersion, expiry } = agreement;
  const warning = expiry.state === "EXPIRING" || expiry.state === "EXPIRED" ? expiryLabel(expiry) : null;

  const onChoose = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const refused = agreementProblem(file);
    setProblem(refused);
    if (refused) return;
    upload.mutate(
      { id: agreement.id, file },
      {
        onSuccess: (saved) => toast.success(`Version ${saved.version} of ${agreement.title} saved.`),
        onError: (e) => setProblem(errorMessage(e)),
      },
    );
  };

  const onDownload = (version: number, fileName: string) => {
    download.mutate(
      { id: agreement.id, version },
      { onSuccess: (blob) => saveBlob(blob, fileName), onError: (e) => toast.error(errorMessage(e)) },
    );
  };

  return (
    <li className="grid gap-2 rounded-xl border bg-card p-3 text-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {agreement.title}
            <StatusBadge tone="neutral">{CLIENT_AGREEMENT_KIND_LABEL[agreement.kind]}</StatusBadge>
            <StatusBadge tone={agreement.status === "ACTIVE" ? "success" : "neutral"}>{CLIENT_AGREEMENT_STATUS_LABEL[agreement.status]}</StatusBadge>
            {warning && <StatusBadge tone="warning">{warning}</StatusBadge>}
            <RenewalStatusBadge status={agreement.renewalStatus} />
          </p>
          <p className="text-xs text-muted-foreground">
            From {formatBusinessDay(agreement.effectiveOn)}
            {agreement.expiresOn ? ` · to ${formatBusinessDay(agreement.expiresOn)}` : " · no expiry date"}
          </p>
          {agreement.serviceType !== null && (
            <p className="text-xs text-muted-foreground">
              {AGREEMENT_SERVICE_TYPE_LABEL[agreement.serviceType]}
              {agreement.commercialModel !== null && ` · ${CLIENT_COMMERCIAL_MODEL_LABEL[agreement.commercialModel]}${feeText(agreement) ? `: ${feeText(agreement)}` : ""}`}
            </p>
          )}
          {agreement.committedHeadcount !== null && (
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Committed headcount {agreement.committedHeadcount} · {agreement.deployedHeadcount} deployed
              {agreement.underCommitmentBy !== null && <StatusBadge tone="warning">Under commitment by {agreement.underCommitmentBy}</StatusBadge>}
            </p>
          )}
        </div>
        {(canEdit || canArchive) && (
          <div className="flex shrink-0 gap-1">
            {canEdit && (
              <>
                <input ref={input} type="file" accept={AGREEMENT_ACCEPT} className="sr-only" tabIndex={-1} aria-label={`New version file for ${agreement.title}`} onChange={onChoose} />
                <Button type="button" variant="ghost" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
                  <Upload /> {upload.isPending ? "Uploading…" : "New version"}
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${agreement.title}`} onClick={onEdit}>
                  <Pencil />
                </Button>
              </>
            )}
            {canArchive && (
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Archive ${agreement.title}`} onClick={onArchive}>
                <Archive />
              </Button>
            )}
          </div>
        )}
      </div>
      {currentVersion ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0">
              <p className="truncate font-medium">{currentVersion.fileName}</p>
              <p className="text-xs text-muted-foreground">
                Version {currentVersion.version} · {formatFileSize(currentVersion.sizeBytes)} · {formatDateTime(currentVersion.uploadedAt)}
              </p>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={download.isPending} onClick={() => onDownload(currentVersion.version, currentVersion.fileName)}>
            <Download /> Download
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No file yet.{canEdit ? " Add the PDF with New version (2 MB or smaller)." : ""}</p>
      )}
      {canEdit && warning && <AgreementRenewalActions clientId={clientId} agreement={agreement} />}
      {problem && <ErrorNote variant="plain" size="xs">{problem}</ErrorNote>}
      {agreement.versionCount > 1 && (
        <div className="grid gap-2">
          <button type="button" className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            All versions ({agreement.versionCount})
          </button>
          {open &&
            (versions.error ? (
              <LoadError error={versions.error} compact />
            ) : !versions.data ? (
              <Skeleton className="h-10" />
            ) : (
              <>
                <ul className="grid gap-1">
                  {versions.data.items.map((v) => (
                    <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="min-w-0 break-words">
                        v{v.version} · {v.fileName} · {formatFileSize(v.sizeBytes)} · {formatDateTime(v.uploadedAt)} · {v.uploadedBy.name}
                      </span>
                      <Button type="button" variant="ghost" size="sm" disabled={download.isPending} aria-label={`Download version ${v.version}`} onClick={() => onDownload(v.version, v.fileName)}>
                        <Download />
                      </Button>
                    </li>
                  ))}
                </ul>
                {versions.data.total > versions.data.pageSize && (
                  <Pager page={versions.data.page} pageSize={versions.data.pageSize} total={versions.data.total} onPage={setVersionPage} />
                )}
              </>
            ))}
        </div>
      )}
    </li>
  );
}
