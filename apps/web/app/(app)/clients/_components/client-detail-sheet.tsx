"use client";

import { CLIENT_BILLING_CYCLE_FIELD, CLIENT_BILLING_CYCLE_LABEL, CLIENT_DROP_PAYOUT_RULE_FIELD, CLIENT_DROP_PAYOUT_RULE_LABEL, CLIENT_COMMERCIAL_FIELD_LABEL, CLIENT_FEE_CTC_BASIS_LABEL, CLIENT_FEE_MODEL_LABEL, CLIENT_SERVICE_TYPE_LABEL, sourcingBasisPhrase, canManage, canSeeClientFee, canReadDeployments, canSeeSettlement, canWriteDeployments } from "@fa/shared";
import { Archive, Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useCustomFields } from "@/lib/custom-field-list";
import { customValueLabel } from "@/lib/custom-fields";
import { formatBusinessDay, formatDateTime } from "@/lib/datetime";
import { clientCode } from "@/lib/codes";
import { billingFeeText } from "@/lib/fee-terms";
import { basisPointsToPercentInput, formatPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { ClientCommercialEdits } from "./client-commercial-edits";
import { ClientFeeEdits } from "./client-fee-edits";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { DetailList, type DetailItem } from "@/components/patterns/detail-list";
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
import { ClientFee } from "./client-fee";
import { ContractChip } from "./contract-chip";
import { useCan } from "@/lib/permissions";
import { canWriteClients, clientCities } from "./format";
import { useArchiveClient, useClient, type Client } from "./queries";

/** One client in a centered dialog: its fields in groups, then its contacts and sub-lists. Edit and archive for the Owner and Managers. */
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
      <SheetContent size="xl">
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
  const seesCommercial = useCan("client_commercial", "view");
  const seesAgreements = useCan("client_agreements", "view");
  const seesDocuments = useCan("client_documents", "view");
  const seesContacts = useCan("client_contacts", "view");
  const seesRateEscalations = useCan("client_rate_escalations", "view");
  const seesEscalations = useCan("client_escalations", "view");
  const seesCovers = useCan("client_covers", "view");
  const seesQuestions = useCan("client_submission_fields", "view");
  const canSetQuestions = useCan("client_submission_fields", "edit");
  const { data: client, error } = useClient(clientId);
  const customFields = useCustomFields("CLIENT");
  const archive = useArchiveClient();
  const [confirming, setConfirming] = useState(false);

  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Client</SheetTitle>
          <SheetDescription className="sr-only">The client could not be loaded.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <LoadError error={error} compact />
        </SheetBody>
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
        <SheetBody className="gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </SheetBody>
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

  const overview: DetailItem[] = [
    { label: "Manager", value: client.manager.id === me.id ? `${client.manager.name} (you)` : client.manager.name },
    { label: "Industry", value: client.industry },
    { label: "Service", value: CLIENT_SERVICE_TYPE_LABEL[client.serviceType] },
    { label: "Onboarding owner", value: client.onboardingOwner?.name ?? null },
    { label: "Added", value: formatDateTime(client.createdAt) },
    {
      label: "Locations",
      wide: true,
      value:
        client.locations.length === 0 ? null : (
          <ul className="grid gap-1">
            {client.locations.map((l) => (
              <li key={`${l.city}|${l.state ?? ""}`}>
                {[l.city, l.state].filter(Boolean).join(", ")}
                {l.address && <span className="block text-xs font-normal text-muted-foreground">{l.address}</span>}
              </li>
            ))}
          </ul>
        ),
    },
  ];
  const billing: DetailItem[] = [
    { label: "Billing city", value: client.city },
    { label: "Billing state", value: client.state },
    { label: "GSTIN", value: client.gstin, mono: true },
    { label: CLIENT_BILLING_CYCLE_FIELD.label, value: client.billingCycle && CLIENT_BILLING_CYCLE_LABEL[client.billingCycle] },
    { label: "Billing days", value: client.billingDays === null ? null : <span className="tabular">{client.billingDays}</span> },
    // The days billing uses: the client's own, else the agency default (T-2508).
    { label: "Payment days", value: <span className="tabular">{client.paymentTerms.days}{client.paymentTerms.source === "DEFAULT" && " (default)"}</span> },
    { label: "Billing address", value: client.address, wide: true },
  ];
  // Client money is for the fee roles only: the API sends it empty to the rest, so the rows are left out (T-2508).
  const seesFee = canSeeClientFee(me.role);
  const fees: (DetailItem | false)[] = [
    seesFee && { label: "Fee", value: client.billingTerms && billingFeeText(client.billingTerms) !== null ? <ClientFee terms={client.billingTerms} /> : null },
    seesFee && { label: CLIENT_COMMERCIAL_FIELD_LABEL.feeCtcBasis, value: client.feeCtcBasis && CLIENT_FEE_CTC_BASIS_LABEL[client.feeCtcBasis] },
    // A Payroll Staffing client has no recruitment fee model: the API sends null and the row is left out (T-2344c).
    client.feeModel !== null && { label: CLIENT_COMMERCIAL_FIELD_LABEL.feeModel, value: CLIENT_FEE_MODEL_LABEL[client.feeModel] },
    seesFee && {
      label: "Sourcing fee",
      value:
        client.sourcingFeePaise !== null ? (
          <span className="tabular">{formatPaise(client.sourcingFeePaise)}</span>
        ) : client.sourcingFeeBasisPoints !== null ? (
          <span className="tabular">
            {basisPointsToPercentInput(client.sourcingFeeBasisPoints)}% of {sourcingBasisPhrase(client.sourcingFeeCtcBasis, client.feeCtcBasis)}
            {client.sourcingFeeCtcBasis === null && " (the fee basis)"}
          </span>
        ) : null,
    },
    { label: "Target joinings", value: client.targetJoinings === null ? null : <span className="tabular">{client.targetJoinings}</span> },
    { label: "Replacement deadline", value: client.replacementDeadlineDays === null ? null : <span className="tabular">{client.replacementDeadlineDays} days</span> },
    { label: CLIENT_DROP_PAYOUT_RULE_FIELD.label, value: CLIENT_DROP_PAYOUT_RULE_LABEL[client.dropPayoutRule] },
    { label: "Replacement conditions", value: client.replacementConditions, wide: true },
  ];
  const contract: DetailItem[] = [
    { label: "Contract starts", value: client.contractStartsOn && formatBusinessDay(client.contractStartsOn) },
    { label: "Contract ends", value: client.contractEndsOn && formatBusinessDay(client.contractEndsOn) },
    { label: "Closing date", value: client.closingDate && formatBusinessDay(client.closingDate) },
  ];

  // The agency's own client fields this role may see (T-2425); none defined = no group.
  const custom: DetailItem[] = (customFields.data?.items ?? []).map((f) => ({ label: f.label, value: customValueLabel(f, client.customFields[f.id]), wide: f.type === "TEXTAREA" }));

  return (
    <>
      <SheetHeader className="pr-12">
        <p className="font-mono text-xs text-muted-foreground">{clientCode(client.code)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>{client.name}</SheetTitle>
          <ClientStatusBadge status={client.status} />
          <ClientApprovalBadge status={client.approvalStatus} />
          <ContractChip days={client.contractEndsInDays} from={client.contractEndsFrom} />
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
      <SheetBody>
        {client.archivedAt && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            {/* Who archived it is recorded from T-461 on; older archives name no one (D-068). */}
            Archived on {formatDateTime(client.archivedAt)}
            {client.archivedBy && ` by ${client.archivedBy.name}`}. It is hidden from the list and can no longer be edited.
          </p>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 rounded-lg border p-4">
          <DetailList title="Overview" items={overview} />
          <DetailList title="Billing" items={billing} />
          <DetailList title="Fees and replacement" items={fees} />
          <DetailList title="Contract" items={contract} />
          <DetailList title="Additional details" items={custom} />
        </div>
        <ClientApproval client={client} canDecide={canApprove} />
        {canSeeClientFee(me.role) && <ClientFeeEdits clientId={client.id} />}
        {canSeeClientFee(me.role) && <ClientCommercialEdits clientId={client.id} />}
        {seesCommercial && <ClientCommercialTerms clientId={client.id} canWrite={canWrite} />}
        {seesRateEscalations && <ClientRateEscalations clientId={client.id} canWrite={canWrite} />}
        {seesEscalations && <ClientEscalations clientId={client.id} canWrite={canWrite} />}
        {seesContacts && <ClientContacts clientId={client.id} canWrite={canWrite} />}
        <ClientSubmissionFields client={client} canSet={canSetQuestions && !archived} />
        {seesQuestions && <ClientCustomFields clientId={client.id} canEdit={!archived} />}
        {seesCovers && <ClientCovers client={client} canSet={canWrite} />}
        {seesDocuments && <ClientGstCertificate clientId={client.id} canWrite={canWrite} />}
        {seesAgreements && <ClientAgreements clientId={client.id} canWrite={canWrite} />}
        {seesDocuments && <ClientDocuments clientId={client.id} canWrite={canWrite} canSeeArchived={canManage(me.role)} />}
        {canReadDeployments(me.role) && <ClientDeployments clientId={client.id} canWrite={canWriteDeployments(me.role) && !archived} maySeeSettlement={canSeeSettlement(me.role)} />}
        <ClientHistory clientId={client.id} />
      </SheetBody>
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
