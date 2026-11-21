"use client";

import { CLIENT_FEE_CTC_BASES, CLIENT_SOURCING_FEE_BASES, CLIENT_SOURCING_FEE_BASIS_LABEL, feeBasisPhrase, sourcingBasisPhrase, CLIENT_FEE_CTC_BASIS_LABEL, CLIENT_FEE_MODEL_LABEL, CLIENT_FEE_MODELS, CLIENT_SERVICE_TYPE_LABEL, CLIENT_SERVICE_TYPES, CLIENT_STATUS_LABEL, CLIENT_STATUSES, REPLACEMENT_DEADLINE_MAX_DAYS, ROLE_LABEL, isOwner, type ClientFeeCtcBasis, type ClientFeeModel, type ClientServiceType, type ClientSourcingFeeBasis, type ClientStatus } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { basisPointsToPercentInput, paiseToRupeeInput, percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import { useCurrentUser } from "@/lib/session";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { ClientLocationFields, clientLocationsBody, initialClientLocationRows } from "./client-location-fields";
import { useCreateClient, useManagerOptions, useOnboardingOwnerOptions, useUpdateClient, type Client } from "./queries";

/** The onboarding owner select's value for "none named": the agency's default, else the Manager (T-1715, D-2191). */
const AGENCY_DEFAULT = "default";

/** Add client (`client` null) or edit client, in a right-hand sheet. Owner and Managers only. */
export function ClientFormSheet({
  client,
  open,
  onOpenChange,
  onSaved,
}: {
  client: Client | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (client: Client) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{client ? "Edit client" : "Add client"}</SheetTitle>
          <SheetDescription>{client ? client.name : "Only the name is required. Add contacts after you save."}</SheetDescription>
        </SheetHeader>
        {open && <ClientForm key={client?.id ?? "new"} client={client} onCancel={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function ClientForm({ client, onCancel, onSaved }: { client: Client | null; onCancel: () => void; onSaved: (client: Client) => void }) {
  const me = useCurrentUser();
  const meIsOwner = isOwner(me.role);
  const create = useCreateClient();
  const update = useUpdateClient();
  const save = client ? update : create;
  const managers = useManagerOptions(meIsOwner);

  const [status, setStatus] = useState<ClientStatus>(client?.status ?? "ACTIVE");
  const [serviceType, setServiceType] = useState<ClientServiceType>(client?.serviceType ?? "RECRUITMENT");
  const [feeCtcBasis, setFeeCtcBasis] = useState<ClientFeeCtcBasis | null>(client?.feeCtcBasis ?? null);
  const [sourcingError, setSourcingError] = useState<string | null>(null);
  // A sourcing fee is a flat amount or a percent of the annual CTC, never both (T-2053, D-2132).
  const [sourcingBasis, setSourcingBasis] = useState<ClientSourcingFeeBasis | null>(client?.sourcingFeeCtcBasis ?? null);
  const [sourcingKind, setSourcingKind] = useState<"AMOUNT" | "PERCENT">(client?.sourcingFeeBasisPoints != null ? "PERCENT" : "AMOUNT");
  const [feeModel, setFeeModel] = useState<ClientFeeModel>(client?.feeModel ?? "PER_JOINING");
  // D-016: the Owner runs a client they leave unassigned, so "Me" is the default.
  const [managerId, setManagerId] = useState(client?.manager.id ?? me.id);
  const [onboardingOwnerId, setOnboardingOwnerId] = useState(client?.onboardingOwner?.id ?? AGENCY_DEFAULT);
  const onboardingOwners = useOnboardingOwnerOptions(managerId);
  // The stored owner stays choosable even when the list no longer has them; the API checks again on save.
  const ownerOptions = (onboardingOwners.data?.items ?? []).map((p) => ({ id: p.id, label: `${p.name} (${ROLE_LABEL[p.role]})` }));
  const storedOwner = client?.onboardingOwner;
  if (storedOwner && !ownerOptions.some((p) => p.id === storedOwner.id)) ownerOptions.unshift({ id: storedOwner.id, label: storedOwner.name });
  const [feeError, setFeeError] = useState<string | null>(null);
  const [locations, setLocations] = useState(() => initialClientLocationRows(client));

  // The current manager stays choosable even when they are no longer an active Manager.
  const managerOptions = managers.data?.items.map((m) => ({ id: m.id, name: m.name })) ?? [];
  if (client && client.manager.id !== me.id && !managerOptions.some((m) => m.id === client.manager.id)) {
    managerOptions.unshift(client.manager);
  }

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const feePaise = rupeeInputToPaise(text("fee"));
    if (feePaise === undefined) {
      setFeeError("Enter the fee in rupees, like 25000 or 25000.50.");
      return;
    }
    setFeeError(null);
    const sourcingText = text("sourcingFee");
    let sourcingFeePaise: number | null = null;
    let sourcingFeeBasisPoints: number | null = null;
    if (sourcingKind === "AMOUNT") {
      const paise = rupeeInputToPaise(sourcingText);
      if (paise === undefined) {
        setSourcingError("Enter the sourcing fee in rupees, like 10000 or 10000.50.");
        return;
      }
      sourcingFeePaise = paise;
    } else if (sourcingText !== "") {
      sourcingFeeBasisPoints = percentInputToBasisPoints(sourcingText);
      if (sourcingFeeBasisPoints === null || sourcingFeeBasisPoints < 1 || sourcingFeeBasisPoints > 10000) {
        setSourcingError("Enter the sourcing fee as a percent above 0 and up to 100, like 8.33.");
        return;
      }
    }
    setSourcingError(null);
    const body = {
      name: text("name"),
      // A new client starts On hold and turns Active on its first approval (T-2052, D-2171).
      status: client ? status : "ON_HOLD",
      serviceType,
      feeModel,
      // Only the Owner picks the manager; a Manager's clients are always their own (D-016).
      ...(meIsOwner ? { managerId } : {}),
      onboardingOwnerId: onboardingOwnerId === AGENCY_DEFAULT ? null : onboardingOwnerId,
      industry: text("industry") || null,
      city: text("city") || null,
      state: text("state") || null,
      address: text("address") || null,
      locations: clientLocationsBody(locations),
      gstin: text("gstin") || null,
      feePaise,
      feeCtcBasis,
      sourcingFeePaise,
      sourcingFeeBasisPoints,
      // Only a percent sourcing fee has a basis; a flat one clears it.
      sourcingFeeCtcBasis: sourcingFeeBasisPoints === null ? null : sourcingBasis,
      billingDays: wholeOrNull(text("billingDays")),
      creditDays: wholeOrNull(text("creditDays")),
      targetJoinings: wholeOrNull(text("targetJoinings")),
      replacementDeadlineDays: wholeOrNull(text("replacementDeadlineDays")),
      closingDate: text("closingDate") || null,
      contractStartsOn: text("contractStartsOn") || null,
      contractEndsOn: text("contractEndsOn") || null,
      ...(client ? { feeChangeReason: text("feeChangeReason") || null } : {}),
    };
    const onSuccess = (saved: Client) => {
      // A Manager's new fee is not applied: the API holds it as a revision for approval (T-1040, D-954).
      const feeAsked = client !== null && !meIsOwner && saved.feePaise !== feePaise;
      toast.success(
        feeAsked
          ? `${saved.name} updated. The new fee is waiting for approval.`
          : client
            ? `${saved.name} updated.`
            : `${saved.name} added.`,
      );
      onSaved(saved);
    };
    if (client) update.mutate({ id: client.id, body }, { onSuccess });
    else create.mutate(body, { onSuccess });
  };

  return (
    <Form error={save.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="name" label="Client name" required>
          <Input id="name" name="name" required maxLength={160} defaultValue={client?.name} placeholder="Deepa Textiles Pvt Ltd" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          {client ? (
            <Field id="status" label="Status">
              <Select value={status} onValueChange={(v) => setStatus(CLIENT_STATUSES.find((s) => s === v) ?? "ACTIVE")}>
                <SelectTrigger id="status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CLIENT_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {CLIENT_STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <p className="self-end text-xs text-muted-foreground">A new client starts on hold. It becomes active once a Manager or the Owner approves it.</p>
          )}
          <Field id="industry" label="Industry">
            <Input id="industry" name="industry" maxLength={80} defaultValue={client?.industry ?? ""} placeholder="BFSI" />
          </Field>
        </div>
        {meIsOwner && (
          <Field id="managerId" label="Manager" required>
            <Select
              value={managerId}
              onValueChange={(v) => {
                setManagerId(v);
                // Who may own onboarding follows the Manager, so a new Manager starts from the agency default.
                setOnboardingOwnerId(AGENCY_DEFAULT);
              }}
            >
              <SelectTrigger id="managerId" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={me.id}>Me ({ROLE_LABEL[me.role]})</SelectItem>
                {managerOptions.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Field id="onboardingOwnerId" label="Onboarding owner" hint="Told when a candidate is selected or joins. The Owner, the Manager or a Team Lead under the Manager.">
          <Select value={onboardingOwnerId} onValueChange={setOnboardingOwnerId}>
            <SelectTrigger id="onboardingOwnerId" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AGENCY_DEFAULT}>Agency default</SelectItem>
              {ownerOptions.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="city" label="Billing city">
            <Input id="city" name="city" maxLength={80} defaultValue={client?.city ?? ""} placeholder="Pune" />
          </Field>
          <Field id="state" label="Billing state" hint="Decides CGST and SGST or IGST on invoices.">
            <Input id="state" name="state" maxLength={80} defaultValue={client?.state ?? ""} placeholder="Maharashtra" />
          </Field>
        </div>
        <Field id="address" label="Billing address">
          <Textarea id="address" name="address" maxLength={500} defaultValue={client?.address ?? ""} placeholder="Street, area, PIN" />
        </Field>
        <ClientLocationFields rows={locations} onChange={setLocations} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="serviceType" label="Service">
            <Select value={serviceType} onValueChange={(v) => setServiceType(CLIENT_SERVICE_TYPES.find((s) => s === v) ?? "RECRUITMENT")}>
              <SelectTrigger id="serviceType" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CLIENT_SERVICE_TYPES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {CLIENT_SERVICE_TYPE_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="feeModel" label="Fee model">
            <Select value={feeModel} onValueChange={(v) => setFeeModel(CLIENT_FEE_MODELS.find((m) => m === v) ?? "PER_JOINING")}>
              <SelectTrigger id="feeModel" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CLIENT_FEE_MODELS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {CLIENT_FEE_MODEL_LABEL[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            id="fee"
            label="Fee (₹)"
            error={feeError}
            hint={client && !meIsOwner ? "A new fee is sent for approval before it applies." : undefined}
          >
            <Input
              id="fee"
              name="fee"
              inputMode="decimal"
              defaultValue={client?.feePaise == null ? "" : paiseToRupeeInput(client.feePaise)}
              placeholder="25000"
              autoComplete="off"
              className="tabular"
              {...invalidProps("fee", feeError)}
            />
          </Field>
          <Field id="feeCtcBasis" label="Fee worked out on">
            <Select value={feeCtcBasis ?? "NONE"} onValueChange={(v) => setFeeCtcBasis(CLIENT_FEE_CTC_BASES.find((b) => b === v) ?? null)}>
              <SelectTrigger id="feeCtcBasis" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="NONE">Not set</SelectItem>
                {CLIENT_FEE_CTC_BASES.map((b) => (
                  <SelectItem key={b} value={b}>
                    {CLIENT_FEE_CTC_BASIS_LABEL[b]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="sourcingFeeKind" label="Sourcing fee as">
            <Select value={sourcingKind} onValueChange={(v) => setSourcingKind(v === "PERCENT" ? "PERCENT" : "AMOUNT")}>
              <SelectTrigger id="sourcingFeeKind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AMOUNT">Flat amount</SelectItem>
                <SelectItem value="PERCENT">Percent of {sourcingBasisPhrase(sourcingBasis, feeCtcBasis)}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {sourcingKind === "PERCENT" && (
            <Field
              id="sourcingFeeCtcBasis"
              label="Sourcing fee worked out on"
              hint="Apart from the fee basis above: changing one never changes the other fee."
            >
              <Select value={sourcingBasis ?? "FOLLOW"} onValueChange={(v) => setSourcingBasis(CLIENT_SOURCING_FEE_BASES.find((b) => b === v) ?? null)}>
                <SelectTrigger id="sourcingFeeCtcBasis" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FOLLOW">Same as the fee ({feeBasisPhrase(feeCtcBasis)})</SelectItem>
                  {CLIENT_SOURCING_FEE_BASES.map((b) => (
                    <SelectItem key={b} value={b}>
                      {CLIENT_SOURCING_FEE_BASIS_LABEL[b]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field
            id="sourcingFee"
            label={sourcingKind === "AMOUNT" ? "One-time sourcing fee (₹)" : "One-time sourcing fee (%)"}
            error={sourcingError}
            hint={`Charged once per joining, apart from the fee above. A Payroll Staffing client's joinings are invoiced at it.${sourcingKind === "PERCENT" ? ` The percent is taken of the ${sourcingBasisPhrase(sourcingBasis, feeCtcBasis)}.` : ""}`}
          >
            <Input
              key={sourcingKind}
              id="sourcingFee"
              name="sourcingFee"
              inputMode="decimal"
              defaultValue={
                sourcingKind === "AMOUNT"
                  ? client?.sourcingFeePaise == null
                    ? ""
                    : paiseToRupeeInput(client.sourcingFeePaise)
                  : client?.sourcingFeeBasisPoints == null
                    ? ""
                    : basisPointsToPercentInput(client.sourcingFeeBasisPoints)
              }
              placeholder={sourcingKind === "AMOUNT" ? "10000" : "8.33"}
              autoComplete="off"
              className="tabular"
              {...invalidProps("sourcingFee", sourcingError)}
            />
          </Field>
        </div>
        {client && (
          <Field id="feeChangeReason" label="Reason for a fee change" hint="Kept in the fee edit history when the sourcing fee or fee basis changes.">
            <Input id="feeChangeReason" name="feeChangeReason" maxLength={500} autoComplete="off" />
          </Field>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="billingDays" label="Billing days">
            <Input
              id="billingDays"
              name="billingDays"
              type="number"
              min={0}
              max={3650}
              step={1}
              defaultValue={client?.billingDays ?? ""}
              placeholder="45"
              className="tabular"
            />
          </Field>
          <Field id="creditDays" label="Credit days">
            <Input
              id="creditDays"
              name="creditDays"
              type="number"
              min={0}
              max={180}
              step={1}
              defaultValue={client?.creditDays ?? ""}
              placeholder="Default"
              className="tabular"
            />
          </Field>
          <Field id="targetJoinings" label="Target joinings">
            <Input
              id="targetJoinings"
              name="targetJoinings"
              type="number"
              min={0}
              max={100000}
              step={1}
              defaultValue={client?.targetJoinings ?? ""}
              placeholder="20"
              className="tabular"
            />
          </Field>
          <Field id="replacementDeadlineDays" label="Replacement deadline days" hint="Days after a drop to send a replacement. Needed to open a replacement case.">
            <Input
              id="replacementDeadlineDays"
              name="replacementDeadlineDays"
              type="number"
              min={1}
              max={REPLACEMENT_DEADLINE_MAX_DAYS}
              step={1}
              defaultValue={client?.replacementDeadlineDays ?? ""}
              placeholder="15"
              className="tabular"
            />
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="contractStartsOn" label="Contract starts">
            <Input id="contractStartsOn" name="contractStartsOn" type="date" defaultValue={client?.contractStartsOn ?? ""} />
          </Field>
          <Field id="contractEndsOn" label="Contract ends" hint="Flagged on the list and dashboard shortly before it ends.">
            <Input id="contractEndsOn" name="contractEndsOn" type="date" defaultValue={client?.contractEndsOn ?? ""} />
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="closingDate" label="Closing date">
            <Input id="closingDate" name="closingDate" type="date" defaultValue={client?.closingDate ?? ""} />
          </Field>
          <Field id="gstin" label="GSTIN">
            <Input
              id="gstin"
              name="gstin"
              maxLength={15}
              defaultValue={client?.gstin ?? ""}
              placeholder="27AAPFU0939F1ZV"
              autoComplete="off"
              autoCapitalize="characters"
              className="font-mono uppercase"
            />
          </Field>
        </div>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : client ? "Save changes" : "Add client"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
