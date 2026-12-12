"use client";

import { CLIENT_BILLING_CYCLE_FIELD, CLIENT_BILLING_CYCLE_LABEL, CLIENT_DROP_PAYOUT_RULE_FIELD, CLIENT_DROP_PAYOUT_RULE_LABEL, CLIENT_FEE_MODEL_LABEL, canSetSubmissionFields, CLIENT_SERVICE_TYPE_LABEL, feeBasisPhrase, sourcingBasisPhrase, RENEWAL_READ_ROLES, canManage, canReadClientAgreements, canReadClientCommercial, canSeeClientFee, canReadDeployments, canSeeSettlement, canWriteDeployments } from "@fa/shared";
import { Archive, Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay, formatDateTime } from "@/lib/datetime";
import { clientCode } from "@/lib/codes";
import { basisPointsToPercentInput, formatPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { ClientCommercialEdits } from "./client-commercial-edits";
import { ClientFeeEdits } from "./client-fee-edits";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { ClientApproval } from "./client-approval";
import { ClientApprovalBadge } from "./client-approval-badge";
import { ClientAgreements } from "./client-agreements";
import { ClientDocuments } from "./client-documents";
import { ClientCommercialTerms } from "./client-commercial-terms";
import { ClientContacts } from "./client-contacts";
import { ClientCovers } from "./client-covers";
import { ClientDeployments } from "./client-deployments";
import { ClientEscalations } from "./client-escalations";
import { ClientGstCertificate } from "./client-gst-certificate";
import { ClientHistory } from "./client-history";
import { ClientRateEscalations } from "./client-rate-escalations";
import { ClientCustomFields } from "./client-custom-fields";
import { ClientSubmissionFields } from "./client-submission-fields";
import { ClientStatusBadge } from "./client-status-badge";
import { ContractChip } from "./contract-chip";
import { useCan } from "@/lib/permissions";
import { canSeeEscalations, canWriteClients, clientCities } from "./format";
import { useArchiveClient, useClient, type Client } from "./queries";

/** One client in a right-hand sheet: every field and its contacts. Edit and archive for the Owner and Managers. */
export function ClientDetailSheet({
  clientId,
  onOpenChange,
  onEdit,
}: {
  clientId: string | null;
  onOpenChange: (open: boolean) => void;
  onEdit: (client: Client) => void;
}) {
  return (
    <Sheet open={clientId !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {clientId && <ClientDetail key={clientId} clientId={clientId} onClose={() => onOpenChange(false)} onEdit={onEdit} />}
      </SheetContent>
    </Sheet>
  );
}

function ClientDetail({ clientId, onClose, onEdit }: { clientId: string; onClose: () => void; onEdit: (client: Client) => void }) {
  const me = useCurrentUser();
  const canEditClient = useCan("clients", "edit");
  const canArchiveClient = useCan("clients", "delete");
  const canApproveClient = useCan("clients", "approve");
  const { data: client, error } = useClient(clientId);
  const archive = useArchiveClient();
  const [confirming, setConfirming] = useState(false);

  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Client</SheetTitle>
          <SheetDescription className="sr-only">The client could not be loaded.</SheetDescription>
        </SheetHeader>
        <div className="mx-4">
          <LoadError error={error} compact />
        </div>
      </>
    );
  }
  if (!client) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading client</SheetTitle>
          <SheetDescription className="sr-only">Loading the client.</SheetDescription>
          <Skeleton className="h-6 w-48" />
        </SheetHeader>
        <div className="grid gap-2 px-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
      </>
    );
  }

  const archived = client.archivedAt !== null;
  const canWrite = canWriteClients(me.role) && !archived;
  const canEdit = canEditClient && !archived;
  const canArchive = canArchiveClient && !archived;
  const canApprove = canApproveClient && !archived;

  const onArchive = () => {
    archive.mutate(client.id, {
      onSuccess: (saved) => {
        toast.success(`${saved.name} archived.`);
        setConfirming(false);
        onClose();
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const fields: [string, React.ReactNode][] = [
    ["Manager", client.manager.id === me.id ? `${client.manager.name} (you)` : client.manager.name],
    ["Industry", client.industry],
    [
      "Locations",
      client.locations.length === 0 ? null : (
        <ul className="grid gap-1">
          {client.locations.map((l) => (
            <li key={`${l.city}|${l.state ?? ""}`}>
              {[l.city, l.state].filter(Boolean).join(", ")}
              {l.address && <span className="block text-xs text-muted-foreground">{l.address}</span>}
            </li>
          ))}
        </ul>
      ),
    ],
    ["Billing city", client.city],
    ["Billing state", client.state],
    ["Billing address", client.address],
    ["GSTIN", client.gstin && <span className="font-mono">{client.gstin}</span>],
    ["Service", CLIENT_SERVICE_TYPE_LABEL[client.serviceType]],
    ["Fee", client.feePaise === null ? null : <span className="tabular">{formatPaise(client.feePaise)}</span>],
    // A Payroll Staffing client has no recruitment fee model: the API sends null and the row is left out (T-2344c).
    ...(client.feeModel === null ? [] : [["Fee model", CLIENT_FEE_MODEL_LABEL[client.feeModel]] satisfies [string, string]]),
    [
      "Sourcing fee",
      client.sourcingFeePaise !== null ? (
        <span className="tabular">{formatPaise(client.sourcingFeePaise)}</span>
      ) : client.sourcingFeeBasisPoints !== null ? (
        <span className="tabular">{basisPointsToPercentInput(client.sourcingFeeBasisPoints)}% of {sourcingBasisPhrase(client.sourcingFeeCtcBasis, client.feeCtcBasis)}
          {client.sourcingFeeCtcBasis === null && " (the fee basis)"}
        </span>
      ) : null,
    ],
    ["Billing days", client.billingDays === null ? null : <span className="tabular">{client.billingDays}</span>],
    ["Payment days", client.creditDays === null ? null : <span className="tabular">{client.creditDays}</span>],
    [CLIENT_BILLING_CYCLE_FIELD.label, client.billingCycle && CLIENT_BILLING_CYCLE_LABEL[client.billingCycle]],
    ["Target joinings", client.targetJoinings === null ? null : <span className="tabular">{client.targetJoinings}</span>],
    ["Replacement deadline", client.replacementDeadlineDays === null ? null : <span className="tabular">{client.replacementDeadlineDays} days</span>],
    ["Replacement conditions", client.replacementConditions],
    [CLIENT_DROP_PAYOUT_RULE_FIELD.label, CLIENT_DROP_PAYOUT_RULE_LABEL[client.dropPayoutRule]],
    ["Onboarding owner", client.onboardingOwner?.name ?? null],
    ["Contract starts", client.contractStartsOn && formatBusinessDay(client.contractStartsOn)],
    ["Contract ends", client.contractEndsOn && formatBusinessDay(client.contractEndsOn)],
    ["Closing date", client.closingDate && formatBusinessDay(client.closingDate)],
    ["Added", formatDateTime(client.createdAt)],
  ];

  return (
    <>
      <SheetHeader className="pr-12">
        <p className="font-mono text-xs text-muted-foreground">{clientCode(client.code)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>{client.name}</SheetTitle>
          <ClientStatusBadge status={client.status} />
          <ClientApprovalBadge status={client.approvalStatus} />
          <ContractChip days={client.contractEndsInDays} />
        </div>
        <SheetDescription>{[client.industry, clientCities(client)].filter(Boolean).join(" · ") || "Client details and contacts."}</SheetDescription>
        {(canEdit || canArchive) && (
          <div className="mt-2 flex gap-2">
            {canEdit && (
              <Button type="button" variant="outline" size="sm" onClick={() => onEdit(client)}>
                <Pencil /> Edit
              </Button>
            )}
            {canArchive && (
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
                <Archive /> Archive
              </Button>
            )}
          </div>
        )}
      </SheetHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
        {client.archivedAt && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            {/* Who archived it is recorded from T-461 on; older archives name no one (D-068). */}
            Archived on {formatDateTime(client.archivedAt)}
            {client.archivedBy && ` by ${client.archivedBy.name}`}. It is hidden from the list and can no longer be edited.
          </p>
        )}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {fields.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words whitespace-pre-line">{value ?? <span className="text-muted-foreground">—</span>}</dd>
            </div>
          ))}
        </dl>
        <ClientApproval client={client} canDecide={canApprove} />
        {canSeeClientFee(me.role) && <ClientFeeEdits clientId={client.id} />}
        {canSeeClientFee(me.role) && <ClientCommercialEdits clientId={client.id} />}
        {canReadClientCommercial(me.role) && <ClientCommercialTerms clientId={client.id} canWrite={canWrite} />}
        {RENEWAL_READ_ROLES.some((r) => r === me.role) && <ClientRateEscalations clientId={client.id} canWrite={canWrite} />}
        {canSeeEscalations(me.role) && <ClientEscalations clientId={client.id} canWrite={canWrite} />}
        <ClientContacts clientId={client.id} canWrite={canWrite} />
        <ClientSubmissionFields client={client} canSet={canSetSubmissionFields(me.role) && !archived} />
        {canSetSubmissionFields(me.role) && <ClientCustomFields clientId={client.id} canEdit={!archived} />}
        {canManage(me.role) && <ClientCovers client={client} canSet={canWrite} />}
        {canReadClientAgreements(me.role) && <ClientGstCertificate clientId={client.id} canWrite={canWrite} />}
        {canReadClientAgreements(me.role) && <ClientAgreements clientId={client.id} canWrite={canWrite} />}
        {canReadClientAgreements(me.role) && <ClientDocuments clientId={client.id} canWrite={canWrite} canSeeArchived={canManage(me.role)} />}
        {canReadDeployments(me.role) && <ClientDeployments clientId={client.id} canWrite={canWriteDeployments(me.role) && !archived} maySeeSettlement={canSeeSettlement(me.role)} />}
        <ClientHistory clientId={client.id} />
      </div>
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Archive ${client.name}?`}
        description="It leaves the clients list and can no longer be edited. Its history stays."
        confirmLabel="Archive client"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </>
  );
}
