"use client";

import {
  CLIENT_BILLING_CYCLE_LABEL,
  CLIENT_BILLING_CYCLES,
  CLIENT_FEE_CTC_BASES,
  CLIENT_FEE_CTC_BASIS_LABEL,
  CLIENT_FEE_MODEL_LABEL,
  CLIENT_FEE_MODELS,
  CLIENT_REPLACEMENT_CONDITIONS_MAX,
  CLIENT_SERVICE_TYPE_LABEL,
  CLIENT_BILLING_CYCLE_FIELD,
  CLIENT_DROP_PAYOUT_RULE_FIELD,
  CLIENT_DROP_PAYOUT_RULE_LABEL,
  CLIENT_DROP_PAYOUT_RULE_WHY,
  CLIENT_DROP_PAYOUT_RULES,
  DEFAULT_CLIENT_DROP_PAYOUT_RULE,
  CLIENT_SERVICE_TYPES,
  CLIENT_SOURCING_FEE_BASES,
  CLIENT_SOURCING_FEE_BASIS_LABEL,
  CLIENT_STATUS_LABEL,
  CLIENT_STATUSES,
  REPLACEMENT_DEADLINE_MAX_DAYS,
  ROLE_LABEL,
  canManage,
  canReadClientAgreements,
  canReadClientCommercial,
  clientFieldsForServiceType,
  commercialModelRefusal,
  commercialTermsError,
  feeBasisPhrase,
  gstinProblem,
  isOwner,
  sourcingBasisPhrase,
  type ClientBillingCycle,
  type ClientDropPayoutRule,
  type ClientFeeCtcBasis,
  type ClientFeeModel,
  type ClientServiceType,
  type ClientSourcingFeeBasis,
  type ClientStatus,
  type CommercialTerms,
  type RecruitmentOnlyClientField,
} from "@fa/shared";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { basisPointsToPercentInput, paiseToRupeeInput, percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { useAppSettings } from "../../settings/_components/queries";
import { ClientAgreements } from "./client-agreements";
import { ClientApproval } from "./client-approval";
import { ClientCommercialTerms } from "./client-commercial-terms";
import { ClientContacts } from "./client-contacts";
import { ClientDocuments } from "./client-documents";
import { CLIENT_FORM_TAB_LABEL, TABS_AFTER_FIRST_SAVE, clientFormTabs, tabOfField, tabsWithErrors, type ClientFormTab } from "./client-form-tabs";
import { ClientLocationFields, clientLocationsBody, initialClientLocationRows } from "./client-location-fields";
import { CommercialTermsFields, draftToTerms, useTermsDraft } from "./commercial-terms-fields";
import { canWriteClients } from "./format";
import { useClient, useCreateClient, useManagerOptions, useOnboardingOwnerOptions, useUpdateClient, type Client } from "./queries";

/** The onboarding owner select's value for "none named": the agency's default, else the Manager (T-1715, D-2191). */
const AGENCY_DEFAULT = "default";

/**
 * Add client (`client` null) or edit client, in a right-hand sheet, as tabs picked by the Client Type (T-2347, D-22347).
 * The first save of a new client keeps the sheet open on the saved client (the caller passes it back as `client`), which
 * opens the Contact & HR and Agreement & documents tabs. Owner and Managers only.
 */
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
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{client ? "Edit client" : "Add client"}</SheetTitle>
          <SheetDescription>
            {client ? client.name : "Only the name is required. Contacts, agreements and documents open after you add the client."}
          </SheetDescription>
        </SheetHeader>
        {open && <ClientForm key={client?.id ?? "new"} client={client} onCancel={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function ClientForm({ client, onCancel, onSaved }: { client: Client | null; onCancel: () => void; onSaved: (client: Client) => void }) {
  const me = useCurrentUser();
  const meIsOwner = isOwner(me.role);
  const canApprove = useCan("clients", "approve");
  const formId = useId();
  const create = useCreateClient();
  const update = useUpdateClient();
  const save = client ? update : create;
  const managers = useManagerOptions(meIsOwner);
  // Both services is offered only while the Owner's setting allows it, or to a client already Both (T-2347a, D-22347a).
  // The settings are Owner-only, so every other role treats the setting as off; the API refuses Both either way.
  const settings = useAppSettings(meIsOwner);
  const allowBoth = settings.data?.find((s) => s.key === "clients.allowBothServiceType")?.value === true;
  const serviceTypes = CLIENT_SERVICE_TYPES.filter((s) => s !== "BOTH" || allowBoth || client?.serviceType === "BOTH");
  // The saved client as it is now: an approval in the Approval tab changes its status and approval.
  const live = useClient(client?.id ?? "", client !== null).data ?? client;

  const [tab, setTab] = useState<ClientFormTab>("company");
  // `null` = untouched: the status follows the saved client, so an approval made in this sheet is never undone by Save.
  const [status, setStatus] = useState<ClientStatus | null>(null);
  const [serviceType, setServiceType] = useState<ClientServiceType>(client?.serviceType ?? "RECRUITMENT");
  const [feeCtcBasis, setFeeCtcBasis] = useState<ClientFeeCtcBasis | null>(client?.feeCtcBasis ?? null);
  const [billingCycle, setBillingCycle] = useState<ClientBillingCycle | null>(client?.billingCycle ?? null);
  const [dropPayoutRule, setDropPayoutRule] = useState<ClientDropPayoutRule>(client?.dropPayoutRule ?? DEFAULT_CLIENT_DROP_PAYOUT_RULE);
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
  const [gstinError, setGstinError] = useState<string | null>(null);
  const [locations, setLocations] = useState(() => initialClientLocationRows(client));
  // Starting commercial terms, new client only and Owner only (T-2344, D-22344): off = none sent.
  const [startingTerms, setStartingTerms] = useState(false);
  const [termsProblem, setTermsProblem] = useState<string | null>(null);
  const fieldsFor = clientFieldsForServiceType(serviceType);
  const draft = useTermsDraft({ model: fieldsFor.commercialModels[0] ?? "FLAT", feePaise: null, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [] });

  // The current manager stays choosable even when they are no longer an active Manager.
  const managerOptions = managers.data?.items.map((m) => ({ id: m.id, name: m.name })) ?? [];
  if (client && client.manager.id !== me.id && !managerOptions.some((m) => m.id === client.manager.id)) {
    managerOptions.unshift(client.manager);
  }

  const tabs = clientFormTabs(serviceType);
  const activeTab = tabs.includes(tab) ? tab : "company";
  const shows = (field: RecruitmentOnlyClientField) => !fieldsFor.refused.includes(field);
  const newPayroll = client === null && serviceType === "PAYROLL_STAFFING";
  // A client moved to Payroll Staffing must clear the recruitment-only values it holds in the same edit (D-22344).
  const clears = (field: RecruitmentOnlyClientField) => client !== null && !shows(field) && !clientFieldsForServiceType(client.serviceType).refused.includes(field);
  const tabOf = (field: string) => tabOfField(field, serviceType);
  const locked = (t: ClientFormTab) => client === null && TABS_AFTER_FIRST_SAVE.includes(t);
  const errorTabs = new Set<ClientFormTab | null>([
    ...tabsWithErrors(save.error, serviceType),
    feeError ? tabOf("feePaise") : null,
    gstinError ? tabOf("gstin") : null,
    sourcingError ? tabOf("sourcingFeePaise") : null,
    termsProblem ? tabOf("commercial") : null,
  ]);

  const effectiveStatus: ClientStatus = status ?? live?.status ?? "ON_HOLD";
  // Active only once the client is approved (T-2052, D-2171); a new client starts On hold. A client that is Active
  // keeps its own status in the list, so the select never shows a value it does not offer.
  const statusOptions: readonly ClientStatus[] = live
    ? CLIENT_STATUSES.filter((s) => s !== "ACTIVE" || live.approvalStatus === "APPROVED" || s === live.status)
    : ["ON_HOLD"];

  const changeServiceType = (next: ClientServiceType) => {
    setServiceType(next);
    // The starting terms keep a model of the new type's family.
    const models = clientFieldsForServiceType(next).commercialModels;
    if (!models.includes(draft.model)) draft.setModel(models[0] ?? "FLAT");
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    // A required or out-of-range input may sit on a hidden tab: open that tab, then let the browser point at it.
    const invalid = formEl.querySelector<HTMLElement>("input:invalid, textarea:invalid");
    if (invalid) {
      const holder = invalid.closest<HTMLElement>("[data-client-tab]")?.dataset.clientTab;
      const at = tabs.find((t) => t === holder);
      if (at) setTab(at);
      window.setTimeout(() => formEl.reportValidity());
      return;
    }
    const form = new FormData(formEl);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const feePaise = newPayroll ? null : rupeeInputToPaise(text("fee"));
    if (feePaise === undefined) {
      setFeeError("Enter the fee in rupees, like 25000 or 25000.50.");
      setTab(tabOf("feePaise") ?? "company");
      return;
    }
    setFeeError(null);
    const sourcingText = text("sourcingFee");
    let sourcingFeePaise: number | null = null;
    let sourcingFeeBasisPoints: number | null = null;
    const sourcingProblem = (message: string) => {
      setSourcingError(message);
      setTab(tabOf("sourcingFeePaise") ?? "company");
    };
    if (sourcingKind === "AMOUNT") {
      const paise = rupeeInputToPaise(sourcingText);
      if (paise === undefined) return sourcingProblem("Enter the sourcing fee in rupees, like 10000 or 10000.50.");
      sourcingFeePaise = paise;
    } else if (sourcingText !== "") {
      sourcingFeeBasisPoints = percentInputToBasisPoints(sourcingText);
      if (sourcingFeeBasisPoints === null || sourcingFeeBasisPoints < 1 || sourcingFeeBasisPoints > 10000) {
        return sourcingProblem("Enter the sourcing fee as a percent above 0 and up to 100, like 8.33.");
      }
    }
    setSourcingError(null);
    // The shared GSTIN rule (T-2441, D-22441), upper-cased like the API. On edit an unchanged GSTIN is not sent, so a
    // value saved before the rule never blocks the save.
    const gstin = text("gstin").toUpperCase();
    const gstinChanged = client === null || gstin !== (client.gstin ?? "");
    const gstinIssue = gstinChanged && gstin ? gstinProblem(gstin) : null;
    setGstinError(gstinIssue);
    if (gstinIssue) {
      setTab(tabOf("gstin") ?? "company");
      return;
    }
    let commercial: CommercialTerms | undefined;
    if (!client && meIsOwner && startingTerms) {
      const next = draftToTerms(draft);
      const problem = typeof next === "string" ? next : (commercialTermsError(next) ?? commercialModelRefusal(next.model, serviceType));
      setTermsProblem(problem);
      if (typeof next === "string" || problem) {
        setTab(tabOf("commercial") ?? "company");
        return;
      }
      commercial = next;
    } else setTermsProblem(null);
    const body = {
      name: text("name"),
      // A new client starts On hold and turns Active on its first approval (T-2052, D-2171).
      status: client ? effectiveStatus : "ON_HOLD",
      serviceType,
      // A Payroll Staffing client refuses the recruitment-only fields (T-2344): they are hidden and not sent. The fee
      // model is a column with a default: a client moving to payroll sends its stored one back unchanged, which the API
      // accepts; a payroll client (fee model null, T-2344c) and a new one leave it out, so the column keeps its value.
      ...(shows("feeModel") ? { feeModel } : client?.feeModel ? { feeModel: client.feeModel } : {}),
      // Only the Owner picks the manager; a Manager's clients are always their own (D-016).
      ...(meIsOwner ? { managerId } : {}),
      onboardingOwnerId: onboardingOwnerId === AGENCY_DEFAULT ? null : onboardingOwnerId,
      industry: text("industry") || null,
      city: text("city") || null,
      state: text("state") || null,
      address: text("address") || null,
      locations: clientLocationsBody(locations),
      ...(gstinChanged ? { gstin: gstin || null } : {}),
      feePaise,
      feeCtcBasis,
      sourcingFeePaise,
      sourcingFeeBasisPoints,
      // Only a percent sourcing fee has a basis; a flat one clears it.
      sourcingFeeCtcBasis: sourcingFeeBasisPoints === null ? null : sourcingBasis,
      billingCycle,
      dropPayoutRule,
      billingDays: wholeOrNull(text("billingDays")),
      creditDays: wholeOrNull(text("creditDays")),
      ...(shows("targetJoinings") ? { targetJoinings: wholeOrNull(text("targetJoinings")) } : clears("targetJoinings") ? { targetJoinings: null } : {}),
      ...(shows("replacementDeadlineDays")
        ? { replacementDeadlineDays: wholeOrNull(text("replacementDeadlineDays")) }
        : clears("replacementDeadlineDays")
          ? { replacementDeadlineDays: null }
          : {}),
      ...(shows("replacementConditions")
        ? { replacementConditions: text("replacementConditions") || null }
        : clears("replacementConditions")
          ? { replacementConditions: null }
          : {}),
      closingDate: text("closingDate") || null,
      contractStartsOn: text("contractStartsOn") || null,
      contractEndsOn: text("contractEndsOn") || null,
      ...(client ? { feeChangeReason: text("feeChangeReason") || null } : {}),
      ...(commercial ? { commercial } : {}),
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
    // A refused field opens the first tab holding one, unless the open tab has one too.
    const onError = (error: unknown) => {
      const hit = tabsWithErrors(error, serviceType);
      if (hit.length > 0 && !hit.includes(activeTab)) setTab(hit[0] ?? "company");
    };
    if (client) update.mutate({ id: client.id, body }, { onSuccess, onError });
    else create.mutate(body, { onSuccess, onError });
  };

  const blocks: [string, React.ReactNode][] = [
    [
      "name",
      <Field key="name" id="name" label="Client name" required>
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
    ["locations", <ClientLocationFields key="locations" rows={locations} onChange={setLocations} />],
    [
      "gstin",
      <Field key="gstin" id="gstin" label="GSTIN" error={gstinError}>
        <Input
          id="gstin"
          name="gstin"
          maxLength={15}
          {...invalidProps("gstin", gstinError)}
          defaultValue={client?.gstin ?? ""}
          placeholder="27AAPFU0939F1ZV"
          autoComplete="off"
          autoCapitalize="characters"
          className="font-mono uppercase"
        />
      </Field>,
    ],
    [
      "feeModel",
      shows("feeModel") && (
        <Field key="feeModel" id="feeModel" label="Fee earned">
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
      ),
    ],
    [
      "feePaise",
      // A new Payroll Staffing client's fee lives in its starting terms only; the API refuses a bare one (T-2344c).
      !newPayroll && (
        <Field key="fee" id="fee" name="feePaise" label="Fee (₹)" error={feeError} hint={client && !meIsOwner ? "A new fee is sent for approval before it applies." : undefined}>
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
      ),
    ],
    [
      "feeCtcBasis",
      <Field key="feeCtcBasis" id="feeCtcBasis" label="Fee worked out on">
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
      </Field>,
    ],
    [
      "targetJoinings",
      shows("targetJoinings") && (
        <Field key="targetJoinings" id="targetJoinings" label="Target joinings">
          <Input id="targetJoinings" name="targetJoinings" type="number" min={0} max={100000} step={1} defaultValue={client?.targetJoinings ?? ""} placeholder="20" className="tabular" />
        </Field>
      ),
    ],
    [
      "sourcingFeePaise",
      <div key="sourcing" className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
        <Field id="sourcingFeeKind" label="Sourcing fee as">
          <Select value={sourcingKind} onValueChange={(v) => setSourcingKind(v === "PERCENT" ? "PERCENT" : "AMOUNT")}>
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
          name={sourcingKind === "AMOUNT" ? "sourcingFeePaise" : "sourcingFeeBasisPoints"}
          label={sourcingKind === "AMOUNT" ? "One-time sourcing fee (₹)" : "One-time sourcing fee (%)"}
          error={sourcingError}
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
            {...invalidProps("sourcingFee", sourcingError)}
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
            <input type="checkbox" className="size-4 accent-primary" checked={startingTerms} onChange={(e) => setStartingTerms(e.target.checked)} />
            Set the commercial terms now
          </label>
          {startingTerms && <CommercialTermsFields draft={draft} idPrefix="starting" namePrefix="commercial." models={fieldsFor.commercialModels} />}
          {termsProblem && <ErrorNote>{termsProblem}</ErrorNote>}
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
        <Field key="replacementDeadlineDays" id="replacementDeadlineDays" label="Replacement deadline days" hint="Days after a drop to send a replacement. Needed to open a replacement case.">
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
        <Select value={billingCycle ?? "NONE"} onValueChange={(v) => setBillingCycle(CLIENT_BILLING_CYCLES.find((c) => c === v) ?? null)}>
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
        <Select value={dropPayoutRule} onValueChange={(v) => setDropPayoutRule(CLIENT_DROP_PAYOUT_RULES.find((r) => r === v) ?? DEFAULT_CLIENT_DROP_PAYOUT_RULE)}>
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
      <Field key="creditDays" id="creditDays" label="Payment days" hint="Days the client has to pay an invoice. Empty = the agency default.">
        <Input id="creditDays" name="creditDays" type="number" min={0} max={180} step={1} defaultValue={client?.creditDays ?? ""} placeholder="Default" className="tabular" />
      </Field>,
    ],
    [
      "billingDays",
      <Field key="billingDays" id="billingDays" label="Billing days">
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
      <div key="status" className="grid gap-2">
        <Field id="status" label="Status">
          <Select value={effectiveStatus} onValueChange={(v) => setStatus(statusOptions.find((s) => s === v) ?? null)}>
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
        {live?.approvalStatus !== "APPROVED" && (
          <p className="text-xs text-muted-foreground">
            {live ? "Active is offered once the client is approved." : "A new client starts on hold. It becomes active once a Manager or the Owner approves it."}
          </p>
        )}
      </div>,
    ],
  ];

  const tabNote = (t: ClientFormTab) => {
    if (locked(t)) return "Add the client first. This tab opens once it is saved.";
    return null;
  };
  const canWrite = canWriteClients(me.role) && live?.archivedAt == null;

  return (
    <div className="flex flex-1 flex-col">
      <Tabs value={activeTab} onValueChange={(v) => setTab(tabs.find((t) => t === v) ?? "company")} className="min-w-0 px-4">
        <TabsList aria-label="Client form sections" className="w-full justify-start overflow-x-auto">
          {tabs.map((t) => (
            <TabsTrigger key={t} value={t} disabled={locked(t)} className="flex-none">
              {CLIENT_FORM_TAB_LABEL[t]}
              {errorTabs.has(t) && (
                <>
                  <span aria-hidden className="size-1.5 rounded-full bg-danger" />
                  <span className="sr-only">, has errors</span>
                </>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <Form id={formId} error={save.error} noValidate onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {/* Every tab's inputs stay mounted (hidden when not open), so one FormData holds the client and Save works from any tab. */}
          {tabs.map((t) => (
            <TabsContent key={t} value={t} forceMount hidden={activeTab !== t} data-client-tab={t} className="grid grid-cols-[minmax(0,1fr)] gap-4 pt-2">
              {tabNote(t) && <p className="text-sm text-muted-foreground">{tabNote(t)}</p>}
              {blocks.filter(([field, node]) => node && tabOf(field) === t).map(([, node]) => node)}
            </TabsContent>
          ))}
          <FormErrorNote />
        </Form>
        {/* The client's own sections write through their own routes, outside the client form (a form never nests a form). */}
        {live && activeTab === tabOf("commercial") && canReadClientCommercial(me.role) && <ClientCommercialTerms clientId={live.id} canWrite={canWrite} />}
        {live && activeTab === "contacts" && <ClientContacts clientId={live.id} canWrite={canWrite} />}
        {live && activeTab === "agreement" && canReadClientAgreements(me.role) && (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            <ClientAgreements clientId={live.id} canWrite={canWrite} />
            <ClientDocuments clientId={live.id} canWrite={canWrite} canSeeArchived={canManage(me.role)} />
          </div>
        )}
        {live && activeTab === "approval" && <ClientApproval client={live} canDecide={canApprove && live.archivedAt == null} />}
      </Tabs>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          {client ? "Close" : "Cancel"}
        </Button>
        <Button type="submit" form={formId} disabled={save.isPending}>
          {save.isPending ? "Saving…" : client ? "Save changes" : "Add client"}
        </Button>
      </SheetFooter>
    </div>
  );
}
