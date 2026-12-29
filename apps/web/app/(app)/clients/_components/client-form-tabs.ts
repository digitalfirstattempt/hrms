import type { ClientServiceType } from "@fa/shared";
import { ApiError } from "@/lib/api/errors";

/**
 * The tabs of the client form (T-2347, D-22347, the client brief): the Client Type picks them. Which fields a type shows
 * comes from `clientFieldsForServiceType` in `@fa/shared`; this file only says where a shown field sits.
 */
export type ClientFormTab =
  | "company"
  | "contacts"
  | "recruitmentCommercials"
  | "payrollCommercials"
  | "replacementPolicy"
  | "paymentTerms"
  | "billingTerms"
  | "agreement"
  | "approval";

export const CLIENT_FORM_TAB_LABEL: Record<ClientFormTab, string> = {
  company: "Company details",
  contacts: "Contact & HR",
  recruitmentCommercials: "Recruitment commercials",
  payrollCommercials: "Payroll commercials",
  replacementPolicy: "Replacement policy",
  paymentTerms: "Payment terms",
  billingTerms: "Billing & payment terms",
  agreement: "Agreement & documents",
  approval: "Approval & status",
};

const RECRUITMENT_TABS: readonly ClientFormTab[] = ["company", "contacts", "recruitmentCommercials", "replacementPolicy", "paymentTerms", "agreement", "approval"];
const PAYROLL_TABS: readonly ClientFormTab[] = ["company", "contacts", "payrollCommercials", "billingTerms", "agreement", "approval"];
/**
 * Both services: every tab of both, commercials then terms, each once. No Billing & payment terms tab (T-2347a, D-22347a):
 * its fields are common to both services and already sit in Recruitment commercials and Payment terms.
 */
const BOTH_TABS: readonly ClientFormTab[] = ["company", "contacts", "recruitmentCommercials", "payrollCommercials", "replacementPolicy", "paymentTerms", "agreement", "approval"];

/** The tabs of a service type, in the brief's order. */
export function clientFormTabs(serviceType: ClientServiceType): readonly ClientFormTab[] {
  switch (serviceType) {
    case "RECRUITMENT":
      return RECRUITMENT_TABS;
    case "PAYROLL_STAFFING":
      return PAYROLL_TABS;
    case "BOTH":
      return BOTH_TABS;
  }
}

/** Tabs the `/clients/new` wizard leaves out, since they need a saved client: they write through the client's own routes (contacts, agreements, documents). */
export const TABS_AFTER_FIRST_SAVE: readonly ClientFormTab[] = ["contacts", "agreement"];

/**
 * Where each API property of the client body sits: the first of its tabs the type has. A field common to both services
 * (fee, sourcing fee, billing cycle, payment days, billing days) shows once, so on a Both client it sits in one tab only
 * (D-22347, D-22347a). Billing cycle and payment days are recruitment commercials (the brief); billing days are payment terms.
 * `commercial` is the starting terms on create and the commercial terms section on edit.
 */
const FIELD_TABS: Record<string, readonly ClientFormTab[]> = {
  name: ["company"],
  serviceType: ["company"],
  industry: ["company"],
  managerId: ["company"],
  onboardingOwnerId: ["company"],
  city: ["company"],
  state: ["company"],
  address: ["company"],
  locations: ["company"],
  gstin: ["company"],
  customFields: ["company"],
  feeModel: ["recruitmentCommercials"],
  targetJoinings: ["recruitmentCommercials"],
  feePaise: ["recruitmentCommercials", "payrollCommercials"],
  feeCtcBasis: ["recruitmentCommercials", "payrollCommercials"],
  feeChangeReason: ["recruitmentCommercials", "payrollCommercials"],
  sourcingFeePaise: ["payrollCommercials", "recruitmentCommercials"],
  sourcingFeeBasisPoints: ["payrollCommercials", "recruitmentCommercials"],
  sourcingFeeCtcBasis: ["payrollCommercials", "recruitmentCommercials"],
  commercial: ["payrollCommercials", "recruitmentCommercials"],
  replacementDeadlineDays: ["replacementPolicy"],
  replacementConditions: ["replacementPolicy"],
  // Common to every type (T-2367): with the replacement policy, else (Payroll Staffing) with the billing terms.
  dropPayoutRule: ["replacementPolicy", "billingTerms"],
  billingCycle: ["recruitmentCommercials", "billingTerms"],
  creditDays: ["recruitmentCommercials", "billingTerms"],
  billingDays: ["paymentTerms", "billingTerms"],
  contractStartsOn: ["agreement"],
  contractEndsOn: ["agreement"],
  closingDate: ["agreement"],
  status: ["approval"],
};

/** The tab that shows API property `field` (`locations.0.city`, `commercial.feePaise` go by their first part), or null. */
export function tabOfField(field: string, serviceType: ClientServiceType): ClientFormTab | null {
  const property = field.split(".")[0] ?? field;
  const tabs = clientFormTabs(serviceType);
  return FIELD_TABS[property]?.find((tab) => tabs.includes(tab)) ?? null;
}

/** The tabs holding a field the API refused (`fields` of a 400), in tab order: each gets an error dot. */
export function tabsWithErrors(error: unknown, serviceType: ClientServiceType): ClientFormTab[] {
  if (!(error instanceof ApiError)) return [];
  const hit = new Set(Object.keys(error.fields).map((field) => tabOfField(field, serviceType)));
  return clientFormTabs(serviceType).filter((tab) => hit.has(tab));
}
