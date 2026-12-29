"use client";

import {
  CLIENT_COMMERCIAL_FIELD_LABEL,
  CLIENT_BILLING_CYCLE_FIELD,
  CLIENT_BILLING_CYCLE_LABEL,
  CLIENT_BILLING_CYCLES,
  CLIENT_DROP_PAYOUT_RULE_FIELD,
  CLIENT_DROP_PAYOUT_RULE_LABEL,
  CLIENT_DROP_PAYOUT_RULE_WHY,
  CLIENT_DROP_PAYOUT_RULES,
  CLIENT_FEE_CTC_BASES,
  CLIENT_FEE_CTC_BASIS_LABEL,
  CLIENT_FEE_MODEL_LABEL,
  CLIENT_FEE_MODELS,
  CLIENT_REPLACEMENT_CONDITIONS_MAX,
  CLIENT_SERVICE_TYPE_LABEL,
  CLIENT_SERVICE_TYPES,
  CLIENT_SOURCING_FEE_BASES,
  CLIENT_SOURCING_FEE_BASIS_LABEL,
  CLIENT_STATUS_LABEL,
  CLIENT_STATUSES,
  DEFAULT_CLIENT_DROP_PAYOUT_RULE,
  REPLACEMENT_DEADLINE_MAX_DAYS,
  ROLE_LABEL,
  clientFieldsForServiceType,
  feeBasisPhrase,
  isOwner,
  sourcingBasisPhrase,
  type ClientBillingCycle,
  type ClientDropPayoutRule,
  type ClientFeeCtcBasis,
  type ClientFeeModel,
  type ClientServiceType,
  type ClientSourcingFeeBasis,
  type ClientStatus,
} from "@fa/shared";
import { useState } from "react";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field, invalidProps } from "@/components/patterns/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCustomFields } from "@/lib/custom-field-list";
import { customTexts, type CustomTexts } from "@/lib/custom-fields";
import { basisPointsToPercentInput, paiseToRupeeInput } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { useServiceTypeOptions } from "./service-type-options";
import { AGENCY_DEFAULT, CUSTOM_PREFIX, clientFormShape, sendsStartingTerms, type ClientFormChoices } from "./client-body";
import { ClientLocationFields, initialClientLocationRows, type ClientLocationRow } from "./client-location-fields";
import { CommercialTermsFields, draftToTerms, useTermsDraft } from "./commercial-terms-fields";
import { useClient, useManagerOptions, useOnboardingOwnerOptions, type Client } from "./queries";

/** The names a client form block is keyed by: the API property it shows (`tabOfField` places it). */
export type ClientFormBlock = [field: string, node: React.ReactNode];

/**
 * The fields of the client form, shared by the edit sheet and the `/clients/new` wizard (T-2447, D-22447): their
 * state, the blocks to render (keyed by API property, so the caller places them in its tabs or steps) and the choices
 * the body builder (`clientFormSave`) reads. `errors` holds the caller's own checks by API property (the API's come from
 * the `Form` around the blocks); `onEdit` runs on every change a select, checkbox or location row makes, and on a custom
 * field with its property, whose error the caller drops (the text is held here, so it is newer than the caller's checks).
 */
export function useClientFormFields(client: Client | null, { errors = {}, onEdit }: { errors?: Readonly<Record<string, string>>; onEdit?: (field?: string) => void } = {}) {
  const me = useCurrentUser();
  const meIsOwner = isOwner(me.role);
  const managers = useManagerOptions(meIsOwner);
  const serviceTypes = useServiceTypeOptions(client?.serviceType);
  // The saved client as it is now: an approval in the Approval tab changes its status and approval.
  const live = useClient(client?.id ?? "", client !== null).data ?? client;

  // `null` = untouched: the status follows the saved client, so an approval made in this sheet is never undone by Save.
  const [status, setStatus] = useState<ClientStatus | null>(null);
  const [serviceType, setServiceType] = useState<ClientServiceType>(client?.serviceType ?? "RECRUITMENT");
  const [feeCtcBasis, setFeeCtcBasis] = useState<ClientFeeCtcBasis | null>(client?.feeCtcBasis ?? null);
  const [billingCycle, setBillingCycle] = useState<ClientBillingCycle | null>(client?.billingCycle ?? null);
  const [dropPayoutRule, setDropPayoutRule] = useState<ClientDropPayoutRule>(client?.dropPayoutRule ?? DEFAULT_CLIENT_DROP_PAYOUT_RULE);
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
  const [locations, setLocations] = useState<ClientLocationRow[]>(() => initialClientLocationRows(client));
  // Starting commercial terms, new client only and Owner only (T-2344, D-22344): off = none sent.
  const [startingTerms, setStartingTerms] = useState(false);
  const fieldsFor = clientFieldsForServiceType(serviceType);
  const draft = useTermsDraft({ model: fieldsFor.commercialModels[0] ?? "FLAT", feePaise: null, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [] });

  // The agency's own client fields (T-2425): what was typed, over the stored value of a field not touched yet.
  const customFields = useCustomFields("CLIENT").data?.items ?? [];
  const [typed, setTyped] = useState<CustomTexts>({});
  const texts = { ...customTexts(customFields, client?.customFields), ...typed };
  const customErrors = Object.fromEntries(Object.entries(errors).flatMap(([field, message]) => (field.startsWith(CUSTOM_PREFIX) ? [[field.slice(CUSTOM_PREFIX.length), message]] : [])));

  // The current manager stays choosable even when they are no longer an active Manager.
  const managerOptions = managers.data?.items.map((m) => ({ id: m.id, name: m.name })) ?? [];
  if (client && client.manager.id !== me.id && !managerOptions.some((m) => m.id === client.manager.id)) {
    managerOptions.unshift(client.manager);
  }

  const { shows, clears, newPayroll } = clientFormShape({ client, serviceType });
  const err = (name: string) => errors[name] ?? null;
  /** A setter that also tells the caller the form changed. */
  const edited =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      onEdit?.();
      set(value);
    };

  const effectiveStatus: ClientStatus = status ?? live?.status ?? "ON_HOLD";
  // Active only once the client is approved (T-2052, D-2171). A client that is Active keeps its own status in the list,
  // so the select never shows a value it does not offer. A new client starts On hold and gets no status select.
  const statusOptions: readonly ClientStatus[] = live ? CLIENT_STATUSES.filter((s) => s !== "ACTIVE" || live.approvalStatus === "APPROVED" || s === live.status) : [];

  const changeServiceType = (next: ClientServiceType) => {
    onEdit?.();
    setServiceType(next);
    // The starting terms keep a model of the new type's family.
    const models = clientFieldsForServiceType(next).commercialModels;
    if (!models.includes(draft.model)) draft.setModel(models[0] ?? "FLAT");
  };

  /** What the body builder reads besides the text inputs. */
  const choices = (): ClientFormChoices => ({
    client,
    meIsOwner,
    status: effectiveStatus,
    serviceType,
    feeModel,
    managerId,
    onboardingOwnerId,
    feeCtcBasis,
    billingCycle,
    dropPayoutRule,
    sourcingKind,
    sourcingBasis,
    locations,
    commercial: sendsStartingTerms({ client, meIsOwner }) && startingTerms ? draftToTerms(draft) : null,
    custom: { fields: customFields, texts },
  });

  /** The chosen manager and onboarding owner in words, for a review. */
  const labels = {
    manager: managerId === me.id ? `Me (${ROLE_LABEL[me.role]})` : (managerOptions.find((m) => m.id === managerId)?.name ?? null),
    onboardingOwner: onboardingOwnerId === AGENCY_DEFAULT ? "Agency default" : (ownerOptions.find((p) => p.id === onboardingOwnerId)?.label ?? null),
  };

  const blocks: ClientFormBlock[] = [
    [
      "name",
      <Field key="name" id="name" label="Client name" required error={err("name")}>
        <Input id="name" name="name" required maxLength={160} defaultValue={client?.name} placeholder="Deepa Textiles Pvt Ltd" autoComplete="off" />
      </Field>,
    ],
    [
      "serviceType",
      <Field
        key="serviceType"
        id="serviceType"
        label="Client type"
        hint={
          clears("replacementDeadlineDays")
            ? "Saving as Payroll Staffing clears the target joinings and the replacement terms."
            : "Picks the tabs below: recruitment, payroll staffing or both."
        }
      >
        <Select value={serviceType} onValueChange={(v) => changeServiceType(CLIENT_SERVICE_TYPES.find((s) => s === v) ?? "RECRUITMENT")}>
          <SelectTrigger id="serviceType" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {serviceTypes.map((s) => (
              <SelectItem key={s} value={s}>
                {CLIENT_SERVICE_TYPE_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>,
    ],
    [
      "industry",
      <Field key="industry" id="industry" label="Industry">
        <Input id="industry" name="industry" maxLength={80} defaultValue={client?.industry ?? ""} placeholder="BFSI" />
      </Field>,
    ],
    [
      "managerId",
      meIsOwner && (
        <Field key="managerId" id="managerId" label="Manager" required>
          <Select
            value={managerId}
            onValueChange={(v) => {
              onEdit?.();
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
      ),
    ],
    [
      "onboardingOwnerId",
      <Field key="onboardingOwnerId" id="onboardingOwnerId" label="Onboarding owner" hint="Told when a candidate is selected or joins. The Owner, the Manager or a Team Lead under the Manager.">
        <Select value={onboardingOwnerId} onValueChange={edited(setOnboardingOwnerId)}>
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
      </Field>,
    ],
    [
      "city",
      <div key="city" className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
        <Field id="city" label="Billing city">
          <Input id="city" name="city" maxLength={80} defaultValue={client?.city ?? ""} placeholder="Pune" />
        </Field>
        <Field id="state" label="Billing state" hint="Decides CGST and SGST or IGST on invoices.">
          <Input id="state" name="state" maxLength={80} defaultValue={client?.state ?? ""} placeholder="Maharashtra" />
        </Field>
      </div>,
    ],
    [
      "address",
      <Field key="address" id="address" label="Billing address">
        <Textarea id="address" name="address" maxLength={500} defaultValue={client?.address ?? ""} placeholder="Street, area, PIN" />
      </Field>,
    ],
    ["locations", <ClientLocationFields key="locations" rows={locations} onChange={edited(setLocations)} />],
    [
      "gstin",
      <Field key="gstin" id="gstin" label="GSTIN" error={err("gstin")}>
        <Input
          id="gstin"
          name="gstin"
          maxLength={15}
          {...invalidProps("gstin", err("gstin"))}
          defaultValue={client?.gstin ?? ""}
          placeholder="27AAPFU0939F1ZV"
          autoComplete="off"
          autoCapitalize="characters"
          className="font-mono uppercase"
        />
      </Field>,
    ],
    [
      "customFields",
      customFields.length > 0 && (
        <CustomFieldInputs
          key="customFields"
          fields={customFields}
          texts={texts}
          errors={customErrors}
          markRequired
          onChange={(id, text) => {
            onEdit?.(`${CUSTOM_PREFIX}${id}`);
            setTyped((t) => ({ ...t, [id]: text }));
          }}
        />
      ),
    ],
    [
      "feeModel",
      shows("feeModel") && (
        <Field key="feeModel" id="feeModel" label={CLIENT_COMMERCIAL_FIELD_LABEL.feeModel}>
          <Select value={feeModel} onValueChange={(v) => edited(setFeeModel)(CLIENT_FEE_MODELS.find((m) => m === v) ?? "PER_JOINING")}>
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
      ),
    ],
    [
      "feePaise",
      // A new Payroll Staffing client's fee lives in its starting terms only; the API refuses a bare one (T-2344c).
      !newPayroll && (
        <Field key="fee" id="fee" name="feePaise" label="Fee (₹)" error={err("feePaise")} hint={client && !meIsOwner ? "A new fee is sent for approval before it applies." : undefined}>
          <Input
            id="fee"
            name="fee"
            inputMode="decimal"
            defaultValue={client?.feePaise == null ? "" : paiseToRupeeInput(client.feePaise)}
            placeholder="25000"
            autoComplete="off"
            className="tabular"
            {...invalidProps("fee", err("feePaise"))}
          />
        </Field>
      ),
    ],
    [
      "feeCtcBasis",
      <Field key="feeCtcBasis" id="feeCtcBasis" label={CLIENT_COMMERCIAL_FIELD_LABEL.feeCtcBasis}>
        <Select value={feeCtcBasis ?? "NONE"} onValueChange={(v) => edited(setFeeCtcBasis)(CLIENT_FEE_CTC_BASES.find((b) => b === v) ?? null)}>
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
      </Field>,
    ],
    [
      "targetJoinings",
      shows("targetJoinings") && (
        <Field key="targetJoinings" id="targetJoinings" label="Target joinings" error={err("targetJoinings")}>
          <Input id="targetJoinings" name="targetJoinings" type="number" min={0} max={100000} step={1} defaultValue={client?.targetJoinings ?? ""} placeholder="20" className="tabular" />
        </Field>
      ),
    ],
    [
      "sourcingFeePaise",
      <div key="sourcing" className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
        <Field id="sourcingFeeKind" label="Sourcing fee as">
          <Select value={sourcingKind} onValueChange={(v) => edited(setSourcingKind)(v === "PERCENT" ? "PERCENT" : "AMOUNT")}>
            <SelectTrigger id="sourcingFeeKind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="AMOUNT">Flat amount</SelectItem>
              <SelectItem value="PERCENT">Percent of salary</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {sourcingKind === "PERCENT" && (
          <Field id="sourcingFeeCtcBasis" label="Sourcing fee worked out on" hint="Apart from the fee basis: changing one never changes the other fee.">
            <Select value={sourcingBasis ?? "FOLLOW"} onValueChange={(v) => edited(setSourcingBasis)(CLIENT_SOURCING_FEE_BASES.find((b) => b === v) ?? null)}>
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
          name={sourcingKind === "AMOUNT" ? "sourcingFeePaise" : "sourcingFeeBasisPoints"}
          label={sourcingKind === "AMOUNT" ? "One-time sourcing fee (₹)" : "One-time sourcing fee (%)"}
          error={err("sourcingFeePaise")}
          hint={`Charged once per joining, apart from the fee. A Payroll Staffing client's joinings are invoiced at it.${sourcingKind === "PERCENT" ? ` The percent is taken of the ${sourcingBasisPhrase(sourcingBasis, feeCtcBasis)}.` : ""}`}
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
            {...invalidProps("sourcingFee", err("sourcingFeePaise"))}
          />
        </Field>
      </div>,
    ],
    [
      "commercial",
      // On edit the commercial terms section below the form is the one writer (T-893); on create only the Owner sets them.
      client ? null : meIsOwner ? (
        <fieldset key="commercial" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
          <legend className="px-1 text-sm font-medium">Starting commercial terms</legend>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={startingTerms} onChange={(e) => edited(setStartingTerms)(e.target.checked)} />
            Set the commercial terms now
          </label>
          {startingTerms && <CommercialTermsFields draft={draft} idPrefix="starting" namePrefix="commercial." models={fieldsFor.commercialModels} />}
          {err("commercial") && <ErrorNote>{err("commercial")}</ErrorNote>}
        </fieldset>
      ) : (
        <p key="commercial" className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          The Owner sets the commercial terms (flat, percentage, slab or monthly charges) once the client is added.
        </p>
      ),
    ],
    [
      "feeChangeReason",
      client && (
        <Field key="feeChangeReason" id="feeChangeReason" label="Reason for a fee change" hint="Kept in the fee edit history when the sourcing fee or fee basis changes.">
          <Input id="feeChangeReason" name="feeChangeReason" maxLength={500} autoComplete="off" />
        </Field>
      ),
    ],
    [
      "replacementDeadlineDays",
      shows("replacementDeadlineDays") && (
        <Field
          key="replacementDeadlineDays"
          id="replacementDeadlineDays"
          label="Replacement deadline days"
          hint="Days after a drop to send a replacement. Needed to open a replacement case."
          error={err("replacementDeadlineDays")}
        >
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
      ),
    ],
    [
      "replacementConditions",
      shows("replacementConditions") && (
        <Field key="replacementConditions" id="replacementConditions" label="Replacement conditions">
          <Textarea
            id="replacementConditions"
            name="replacementConditions"
            maxLength={CLIENT_REPLACEMENT_CONDITIONS_MAX}
            defaultValue={client?.replacementConditions ?? ""}
            placeholder="Free replacement if the candidate leaves within the period, once per placement."
          />
        </Field>
      ),
    ],
    [
      "billingCycle",
      <Field key="billingCycle" id="billingCycle" label={CLIENT_BILLING_CYCLE_FIELD.label} hint={CLIENT_BILLING_CYCLE_FIELD.hint}>
        <Select value={billingCycle ?? "NONE"} onValueChange={(v) => edited(setBillingCycle)(CLIENT_BILLING_CYCLES.find((c) => c === v) ?? null)}>
          <SelectTrigger id="billingCycle" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="NONE">Not set</SelectItem>
            {CLIENT_BILLING_CYCLES.map((c) => (
              <SelectItem key={c} value={c}>
                {CLIENT_BILLING_CYCLE_LABEL[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>,
    ],
    [
      "dropPayoutRule",
      <Field
        key="dropPayoutRule"
        id="dropPayoutRule"
        label={CLIENT_DROP_PAYOUT_RULE_FIELD.label}
        hint={
          <>
            <span className="block">
              {CLIENT_DROP_PAYOUT_RULE_FIELD.hint}. {CLIENT_DROP_PAYOUT_RULE_FIELD.why}
            </span>
            <span className="block">
              {CLIENT_DROP_PAYOUT_RULE_LABEL[dropPayoutRule]}: {CLIENT_DROP_PAYOUT_RULE_WHY[dropPayoutRule]}
            </span>
          </>
        }
      >
        <Select value={dropPayoutRule} onValueChange={(v) => edited(setDropPayoutRule)(CLIENT_DROP_PAYOUT_RULES.find((r) => r === v) ?? DEFAULT_CLIENT_DROP_PAYOUT_RULE)}>
          <SelectTrigger id="dropPayoutRule" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CLIENT_DROP_PAYOUT_RULES.map((r) => (
              <SelectItem key={r} value={r}>
                {CLIENT_DROP_PAYOUT_RULE_LABEL[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>,
    ],
    [
      "creditDays",
      <Field key="creditDays" id="creditDays" label="Payment days" hint="Days the client has to pay an invoice. Empty = the agency default." error={err("creditDays")}>
        <Input id="creditDays" name="creditDays" type="number" min={0} max={180} step={1} defaultValue={client?.creditDays ?? ""} placeholder="Default" className="tabular" />
      </Field>,
    ],
    [
      "billingDays",
      <Field key="billingDays" id="billingDays" label="Billing days" error={err("billingDays")}>
        <Input id="billingDays" name="billingDays" type="number" min={0} max={3650} step={1} defaultValue={client?.billingDays ?? ""} placeholder="45" className="tabular" />
      </Field>,
    ],
    [
      "contractStartsOn",
      <div key="contract" className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
        <Field id="contractStartsOn" label="Contract starts">
          <Input id="contractStartsOn" name="contractStartsOn" type="date" defaultValue={client?.contractStartsOn ?? ""} />
        </Field>
        <Field id="contractEndsOn" label="Contract ends" hint="Flagged on the list and dashboard shortly before it ends.">
          <Input id="contractEndsOn" name="contractEndsOn" type="date" defaultValue={client?.contractEndsOn ?? ""} />
        </Field>
      </div>,
    ],
    [
      "closingDate",
      <Field key="closingDate" id="closingDate" label="Closing date">
        <Input id="closingDate" name="closingDate" type="date" defaultValue={client?.closingDate ?? ""} />
      </Field>,
    ],
    [
      "status",
      live && (
        <div key="status" className="grid gap-2">
          <Field id="status" label="Status">
            <Select value={effectiveStatus} onValueChange={(v) => edited(setStatus)(statusOptions.find((s) => s === v) ?? null)}>
              <SelectTrigger id="status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map((s) => (
                  <SelectItem key={s} value={s}>
                    {CLIENT_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {live.approvalStatus !== "APPROVED" && <p className="text-xs text-muted-foreground">Active is offered once the client is approved.</p>}
        </div>
      ),
    ],
  ];

  return { me, meIsOwner, live, serviceType, blocks, choices, labels };
}
