import {
  CLIENT_COMMERCIAL_FIELD_LABEL,
  CLIENT_BILLING_CYCLE_FIELD,
  CLIENT_BILLING_CYCLE_LABEL,
  CLIENT_COMMERCIAL_MODEL_LABEL,
  CLIENT_DROP_PAYOUT_RULE_FIELD,
  CLIENT_DROP_PAYOUT_RULE_LABEL,
  CLIENT_FEE_CTC_BASIS_LABEL,
  CLIENT_FEE_MODEL_LABEL,
  CLIENT_SERVICE_TYPE_LABEL,
  sourcingBasisPhrase,
  type ClientServiceType,
} from "@fa/shared";
import type { ReviewSection } from "@/components/patterns/review-cards";
import { customFieldsBody, customReviewRows } from "@/lib/custom-fields";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { clientFormShape, sendsStartingTerms, type ClientFormChoices, type ClientFormText } from "./client-body";
import { CLIENT_FORM_TAB_LABEL, TABS_AFTER_FIRST_SAVE, clientFormTabs, tabOfField, type ClientFormTab } from "./client-form-tabs";
import { clientLocationsBody } from "./client-location-fields";

/**
 * A step of the `/clients/new` wizard (T-2447, D-22447): the edit sheet's tabs that hold fields on create, then Review.
 * Contact & HR and Agreement & documents open on the client once it is added (as in the sheet); Approval & status holds
 * only the status, which a new client never picks (it starts On hold).
 */
export type ClientWizardStep = Exclude<ClientFormTab, "contacts" | "agreement" | "approval"> | "review";

const NOT_A_STEP: readonly ClientFormTab[] = [...TABS_AFTER_FIRST_SAVE, "approval"];

/** The wizard's steps for a client type, in the sheet's tab order, ending with Review. */
export function clientWizardSteps(serviceType: ClientServiceType): ClientWizardStep[] {
  const fieldSteps = clientFormTabs(serviceType).filter((tab): tab is Exclude<ClientWizardStep, "review"> => !NOT_A_STEP.includes(tab));
  return [...fieldSteps, "review"];
}

export const CLIENT_WIZARD_STEP_LABEL: Record<ClientWizardStep, string> = {
  company: CLIENT_FORM_TAB_LABEL.company,
  recruitmentCommercials: CLIENT_FORM_TAB_LABEL.recruitmentCommercials,
  payrollCommercials: CLIENT_FORM_TAB_LABEL.payrollCommercials,
  replacementPolicy: CLIENT_FORM_TAB_LABEL.replacementPolicy,
  paymentTerms: CLIENT_FORM_TAB_LABEL.paymentTerms,
  billingTerms: CLIENT_FORM_TAB_LABEL.billingTerms,
  review: "Review and add",
};

/** Each step's one-line subtitle, the second line of its tab and of the step card (spec PT-7). */
export const CLIENT_WIZARD_STEP_SUBTITLE: Record<ClientWizardStep, string> = {
  company: "Who the client is and who runs it",
  recruitmentCommercials: "Fees for each joining",
  payrollCommercials: "Sourcing fee and staffing terms",
  replacementPolicy: "Replacements and drops",
  paymentTerms: "When invoices are raised",
  billingTerms: "How and when the client pays",
  review: "Check everything, then add",
};

/** The step index that shows API property `field` (`locations.0.city` goes by its first part), or `null`. */
export function clientStepOfField(field: string, serviceType: ClientServiceType): number | null {
  const tab = tabOfField(field, serviceType);
  if (tab === null) return null;
  const at = clientWizardSteps(serviceType).indexOf(tab as ClientWizardStep);
  return at < 0 ? null : at;
}

/** The first step holding a field the API refused (`fields` of an `ApiError`), or `null`. */
export function firstClientStepWithFieldError(fields: Readonly<Record<string, readonly string[]>>, serviceType: ClientServiceType): number | null {
  const steps = Object.keys(fields)
    .map((field) => clientStepOfField(field, serviceType))
    .filter((step): step is number => step !== null);
  return steps.length === 0 ? null : Math.min(...steps);
}

/** What the browser's checks found on an input (`ValidityState`), and its limits. */
export type NativeCheck = {
  name: string;
  validity: Pick<ValidityState, "valid" | "valueMissing" | "rangeUnderflow" | "rangeOverflow" | "stepMismatch" | "badInput" | "tooLong">;
  min: string;
  max: string;
  maxLength: number;
};

/**
 * The sentence for an input the browser finds invalid (its `required`, `min`, `max`, `step` and `maxLength`), or `null`
 * when it is fine. The rules stay on the inputs; this only words them.
 */
export function nativeProblem(check: NativeCheck): string | null {
  const v = check.validity;
  if (v.valid) return null;
  if (v.valueMissing) return check.name === "name" ? "Enter the client name." : "Fill in this field.";
  if (v.badInput || v.stepMismatch) return "Enter a whole number.";
  if (v.rangeUnderflow) return `Enter ${check.min} or more.`;
  if (v.rangeOverflow) return `Enter ${check.max} or less.`;
  if (v.tooLong) return `Use ${check.maxLength} characters or fewer.`;
  return "Check this value.";
}

/** Typed rupees as money, the typed text when it is not an amount, `null` when empty. */
function moneyText(typed: string): string | null {
  if (typed === "") return null;
  const paise = rupeeInputToPaise(typed);
  return paise === null || paise === undefined ? typed : formatPaise(paise);
}

const days = (typed: string) => (typed === "" ? null : `${typed} days`);

/** The chosen manager and onboarding owner in words (`null` = not known yet). */
export type ClientFormLabels = { manager: string | null; onboardingOwner: string | null };

/**
 * The review step's cards (spec PT-8): one per field step, with what the wizard will send in words and an Edit link back
 * to that step. Only the fields the client type shows are listed; an empty value reads "Not stated" in `ReviewCards`.
 */
export function clientReviewSections(text: ClientFormText, c: ClientFormChoices, labels: ClientFormLabels): ReviewSection[] {
  const { shows, newPayroll } = clientFormShape(c);
  const sourcing = text("sourcingFee");
  const commercial = !sendsStartingTerms(c)
    ? "Set by the Owner once the client is added"
    : c.commercial === null
      ? "Set once the client is added"
      : typeof c.commercial === "string"
        ? null
        : CLIENT_COMMERCIAL_MODEL_LABEL[c.commercial.model];
  const rows: { field: string; label: string; value: string | null; shown?: boolean }[] = [
    { field: "name", label: "Client name", value: text("name") || null },
    { field: "serviceType", label: "Client type", value: CLIENT_SERVICE_TYPE_LABEL[c.serviceType] },
    { field: "industry", label: "Industry", value: text("industry") || null },
    { field: "managerId", label: "Manager", value: labels.manager, shown: c.meIsOwner },
    { field: "onboardingOwnerId", label: "Onboarding owner", value: labels.onboardingOwner },
    { field: "city", label: "Billing city", value: text("city") || null },
    { field: "state", label: "Billing state", value: text("state") || null },
    { field: "address", label: "Billing address", value: text("address") || null },
    {
      field: "locations",
      label: "Locations",
      value:
        clientLocationsBody(c.locations)
          .map((l) => [l.city, l.state].filter(Boolean).join(", "))
          .join("; ") || null,
    },
    { field: "gstin", label: "GSTIN", value: text("gstin").toUpperCase() || null },
    ...customReviewRows(c.custom.fields, customFieldsBody(c.custom.fields, c.custom.texts).body).map((row) => ({ field: "customFields", ...row })),
    { field: "feeModel", label: CLIENT_COMMERCIAL_FIELD_LABEL.feeModel, value: CLIENT_FEE_MODEL_LABEL[c.feeModel], shown: shows("feeModel") },
    { field: "feePaise", label: "Fee", value: moneyText(text("fee")), shown: !newPayroll },
    { field: "feeCtcBasis", label: CLIENT_COMMERCIAL_FIELD_LABEL.feeCtcBasis, value: c.feeCtcBasis ? CLIENT_FEE_CTC_BASIS_LABEL[c.feeCtcBasis] : "Not set" },
    { field: "targetJoinings", label: "Target joinings", value: text("targetJoinings") || null, shown: shows("targetJoinings") },
    {
      field: "sourcingFeePaise",
      label: "One-time sourcing fee",
      value: c.sourcingKind === "AMOUNT" ? moneyText(sourcing) : sourcing ? `${sourcing}% of the ${sourcingBasisPhrase(c.sourcingBasis, c.feeCtcBasis)}` : null,
    },
    { field: "commercial", label: "Starting commercial terms", value: commercial },
    { field: "replacementDeadlineDays", label: "Replacement deadline", value: days(text("replacementDeadlineDays")), shown: shows("replacementDeadlineDays") },
    { field: "replacementConditions", label: "Replacement conditions", value: text("replacementConditions") || null, shown: shows("replacementConditions") },
    { field: "dropPayoutRule", label: CLIENT_DROP_PAYOUT_RULE_FIELD.label, value: CLIENT_DROP_PAYOUT_RULE_LABEL[c.dropPayoutRule] },
    { field: "billingCycle", label: CLIENT_BILLING_CYCLE_FIELD.label, value: c.billingCycle ? CLIENT_BILLING_CYCLE_LABEL[c.billingCycle] : "Not set" },
    { field: "creditDays", label: "Payment days", value: days(text("creditDays")) ?? "Agency default" },
    { field: "billingDays", label: "Billing days", value: days(text("billingDays")) },
  ];
  const steps = clientWizardSteps(c.serviceType);
  return steps.slice(0, -1).map((step, index) => ({
    key: step,
    title: CLIENT_WIZARD_STEP_LABEL[step],
    step: index,
    rows: rows.filter((r) => r.shown !== false && clientStepOfField(r.field, c.serviceType) === index).map(({ label, value }) => ({ label, value })),
  }));
}

/** The value a done tab shows under its title: the first row of its review card that has one. */
export function clientStepValue(index: number, sections: readonly ReviewSection[]): string | null {
  return sections.find((s) => s.step === index)?.rows.find((r) => r.value !== null && r.value !== "")?.value ?? null;
}

/** What the review says is still missing: each problem as "<step>: <sentence>", in step order. */
export function clientReviewMissing(problems: Readonly<Record<string, string>>, serviceType: ClientServiceType): string[] {
  const steps = clientWizardSteps(serviceType);
  return Object.entries(problems)
    .map(([field, message]) => ({ step: clientStepOfField(field, serviceType), message }))
    .filter((p): p is { step: number; message: string } => p.step !== null)
    .sort((a, b) => a.step - b.step)
    .map((p) => `${CLIENT_WIZARD_STEP_LABEL[steps[p.step] ?? "company"]}: ${p.message}`);
}

/** The add-client wizard (T-2447, D-22447). */
export const CLIENT_NEW_HREF = "/clients/new";

/** The clients list, with client `id` opened when given (`?open=`, T-785b). */
export function clientListHref(id?: string): string {
  return id ? `/clients?open=${encodeURIComponent(id)}` : "/clients";
}
