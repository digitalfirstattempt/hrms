import {
  clientFieldsForServiceType,
  commercialModelRefusal,
  commercialTermsError,
  gstinProblem,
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
import { changedCustomBody, customAnswersBody, customFieldsBody, missingRequired, type CustomFieldDef, type CustomTexts } from "@/lib/custom-fields";
import { percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import { clientLocationsBody, type ClientLocationRow } from "./client-location-fields";
import type { Client } from "./queries";

/** The onboarding owner select's value for "none named": the agency's default, else the Manager (T-1715, D-2191). */
export const AGENCY_DEFAULT = "default";

/** The text of a form input by its `name`, trimmed (empty when absent). */
export type ClientFormText = (name: string) => string;

/** What the client form holds outside its text inputs: the choices made in selects, the rows and the starting terms. */
export type ClientFormChoices = {
  /** The client being edited, or `null` on add. */
  client: Client | null;
  meIsOwner: boolean;
  /** The status the edit sends (the add always sends On hold). */
  status: ClientStatus;
  serviceType: ClientServiceType;
  feeModel: ClientFeeModel;
  managerId: string;
  /** A person's id, or `AGENCY_DEFAULT`. */
  onboardingOwnerId: string;
  feeCtcBasis: ClientFeeCtcBasis | null;
  billingCycle: ClientBillingCycle | null;
  dropPayoutRule: ClientDropPayoutRule;
  sourcingKind: "AMOUNT" | "PERCENT";
  sourcingBasis: ClientSourcingFeeBasis | null;
  locations: ClientLocationRow[];
  /** The starting terms as `draftToTerms` gives them (a sentence = not valid), or `null` when none are sent. */
  commercial: CommercialTerms | string | null;
  /** The agency's live client fields the caller may see, and what their inputs hold (T-2425). */
  custom: { fields: readonly CustomFieldDef[]; texts: CustomTexts };
};

/** The property of a custom field in the body and in the API's `fields`: `customFields.<id>`. */
export const CUSTOM_PREFIX = "customFields.";

/** The fields the form itself checks before it sends (the API checks everything again). */
export type ClientFormProblemField = "feePaise" | "sourcingFeePaise" | "gstin" | "commercial";
/** The problems by API property; a custom field is `customFields.<id>`. */
export type ClientFormProblems = Partial<Record<ClientFormProblemField, string>> & Record<`${typeof CUSTOM_PREFIX}${string}`, string>;

/** The order the checks run in: the first field with a problem decides the tab or step the form opens. Custom fields come last. */
export const CLIENT_FORM_PROBLEM_ORDER: readonly ClientFormProblemField[] = ["feePaise", "sourcingFeePaise", "gstin", "commercial"];

export const FEE_MESSAGE = "Enter the fee in rupees, like 25000 or 25000.50.";
export const SOURCING_AMOUNT_MESSAGE = "Enter the sourcing fee in rupees, like 10000 or 10000.50.";
export const SOURCING_PERCENT_MESSAGE = "Enter the sourcing fee as a percent above 0 and up to 100, like 8.33.";

/** Which fields the service type shows, and what an edit to Payroll Staffing must clear (T-2344, D-22344). */
export function clientFormShape(c: Pick<ClientFormChoices, "client" | "serviceType">) {
  const fieldsFor = clientFieldsForServiceType(c.serviceType);
  const shows = (field: RecruitmentOnlyClientField) => !fieldsFor.refused.includes(field);
  // A client moved to Payroll Staffing must clear the recruitment-only values it holds in the same edit (D-22344).
  const clears = (field: RecruitmentOnlyClientField) =>
    c.client !== null && !shows(field) && !clientFieldsForServiceType(c.client.serviceType).refused.includes(field);
  // A new Payroll Staffing client's fee lives in its starting terms only; the API refuses a bare one (T-2344c).
  const newPayroll = c.client === null && c.serviceType === "PAYROLL_STAFFING";
  return { fieldsFor, shows, clears, newPayroll };
}

/** `problems` without the one of `field`: an edited custom field drops its own error. */
export function withoutProblem<T extends Readonly<Record<string, string>>>(problems: T, field: string): T {
  return Object.fromEntries(Object.entries(problems).filter(([key]) => key !== field)) as T;
}

/** Whether starting terms may be sent: a new client, by the Owner (T-2344, D-22344). */
export function sendsStartingTerms(c: Pick<ClientFormChoices, "client" | "meIsOwner">): boolean {
  return c.client === null && c.meIsOwner;
}

function sourcingOf(text: ClientFormText, c: ClientFormChoices): { paise: number | null; basisPoints: number | null } | string {
  const typed = text("sourcingFee");
  // A sourcing fee is a flat amount or a percent of the annual CTC, never both (T-2053, D-2132).
  if (c.sourcingKind === "AMOUNT") {
    const paise = rupeeInputToPaise(typed);
    return paise === undefined ? SOURCING_AMOUNT_MESSAGE : { paise, basisPoints: null };
  }
  if (typed === "") return { paise: null, basisPoints: null };
  const basisPoints = percentInputToBasisPoints(typed);
  if (basisPoints === null || basisPoints < 1 || basisPoints > 10000) return SOURCING_PERCENT_MESSAGE;
  return { paise: null, basisPoints };
}

function gstinOf(text: ClientFormText, c: ClientFormChoices) {
  // The shared GSTIN rule (T-2441, D-22441), upper-cased like the API. On edit an unchanged GSTIN is not sent, so a
  // value saved before the rule never blocks the save.
  const gstin = text("gstin").toUpperCase();
  const changed = c.client === null || gstin !== (c.client.gstin ?? "");
  return { gstin, changed, problem: changed && gstin ? gstinProblem(gstin) : null };
}

/**
 * The custom values to send (T-2425): the filled ones of a new client, the changed ones of an edit. Sent even when empty,
 * so the API checks the required ones (T-2425a); left out only when the agency has no field.
 */
function customOf(c: ClientFormChoices) {
  const { fields, texts } = c.custom;
  const values = c.client === null ? customAnswersBody(fields, texts).body : changedCustomBody(customFieldsBody(fields, texts).body ?? {}, c.client.customFields);
  return fields.length > 0 ? { customFields: values ?? {} } : {};
}

function commercialProblem(c: ClientFormChoices): string | null {
  if (!sendsStartingTerms(c) || c.commercial === null) return null;
  if (typeof c.commercial === "string") return c.commercial;
  return commercialTermsError(c.commercial) ?? commercialModelRefusal(c.commercial.model, c.serviceType);
}

/** What is wrong with the typed fee, sourcing fee, GSTIN and starting terms, by API property; empty = fine. */
export function clientFormProblems(text: ClientFormText, c: ClientFormChoices): ClientFormProblems {
  const problems: ClientFormProblems = {};
  if (!clientFormShape(c).newPayroll && rupeeInputToPaise(text("fee")) === undefined) problems.feePaise = FEE_MESSAGE;
  const sourcing = sourcingOf(text, c);
  if (typeof sourcing === "string") problems.sourcingFeePaise = sourcing;
  const gstin = gstinOf(text, c).problem;
  if (gstin) problems.gstin = gstin;
  const terms = commercialProblem(c);
  if (terms) problems.commercial = terms;
  const { fields, texts } = c.custom;
  for (const [id, message] of Object.entries({ ...customFieldsBody(fields, texts).errors, ...missingRequired(fields, texts) })) problems[`${CUSTOM_PREFIX}${id}`] = message;
  return problems;
}

/** The first field with a problem, in check order, or `null`. */
export function firstProblemField(problems: ClientFormProblems): string | null {
  const custom = Object.keys(problems).find((field) => field.startsWith(CUSTOM_PREFIX));
  return CLIENT_FORM_PROBLEM_ORDER.find((field) => problems[field] !== undefined) ?? custom ?? null;
}

/**
 * The request body of the add and edit forms (one builder for the edit sheet and the `/clients/new` wizard, T-2447,
 * D-22447), with the fee it asks for; or the problems that stop it.
 */
export function clientFormSave(text: ClientFormText, c: ClientFormChoices) {
  const problems = clientFormProblems(text, c);
  const sourcing = sourcingOf(text, c);
  if (firstProblemField(problems) !== null || typeof sourcing === "string") return { ok: false as const, problems };
  const { client, meIsOwner } = c;
  const { shows, clears, newPayroll } = clientFormShape(c);
  const feePaise = newPayroll ? null : (rupeeInputToPaise(text("fee")) ?? null);
  const gstin = gstinOf(text, c);
  const commercial = sendsStartingTerms(c) && c.commercial !== null && typeof c.commercial !== "string" ? c.commercial : undefined;
  const body = {
    name: text("name"),
    // A new client starts On hold and turns Active on its first approval (T-2052, D-2171).
    status: client ? c.status : ("ON_HOLD" as const),
    serviceType: c.serviceType,
    // A Payroll Staffing client refuses the recruitment-only fields (T-2344): they are hidden and not sent. The fee
    // model is a column with a default: a client moving to payroll sends its stored one back unchanged, which the API
    // accepts; a payroll client (fee model null, T-2344c) and a new one leave it out, so the column keeps its value.
    ...(shows("feeModel") ? { feeModel: c.feeModel } : client?.feeModel ? { feeModel: client.feeModel } : {}),
    // Only the Owner picks the manager; a Manager's clients are always their own (D-016).
    ...(meIsOwner ? { managerId: c.managerId } : {}),
    onboardingOwnerId: c.onboardingOwnerId === AGENCY_DEFAULT ? null : c.onboardingOwnerId,
    industry: text("industry") || null,
    city: text("city") || null,
    state: text("state") || null,
    address: text("address") || null,
    locations: clientLocationsBody(c.locations),
    ...(gstin.changed ? { gstin: gstin.gstin || null } : {}),
    feePaise,
    feeCtcBasis: c.feeCtcBasis,
    sourcingFeePaise: sourcing.paise,
    sourcingFeeBasisPoints: sourcing.basisPoints,
    // Only a percent sourcing fee has a basis; a flat one clears it.
    sourcingFeeCtcBasis: sourcing.basisPoints === null ? null : c.sourcingBasis,
    billingCycle: c.billingCycle,
    dropPayoutRule: c.dropPayoutRule,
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
    ...customOf(c),
  };
  return { ok: true as const, body, feePaise };
}

/** A reader for the text inputs of `form` by name, trimmed. */
export function formText(form: HTMLFormElement): ClientFormText {
  const data = new FormData(form);
  return (name) => {
    const value = data.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
}
