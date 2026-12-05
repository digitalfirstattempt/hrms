import { EMAIL_MESSAGE, gstinProblem, isEmail, isPin, normalizePhone, PHONE_MESSAGE, PIN_MESSAGE } from "@fa/shared";

/** The contact and tax inputs of the registration form, as typed (trimmed). */
export type RegistrationContactValues = { contactEmail: string; contactPhone: string; alternatePhone: string; gstin: string; basePin: string };

/**
 * What is wrong with the registration form's email, mobiles, GSTIN and PIN, by input name (T-2441a, D-22441): the shared
 * rules `RegisterVendorDto` checks. An empty input is left to the browser's `required` and the API's own sentence.
 */
export function registrationProblems(values: RegistrationContactValues): Partial<Record<keyof RegistrationContactValues, string>> {
  const problems: Partial<Record<keyof RegistrationContactValues, string>> = {};
  if (values.contactEmail && !isEmail(values.contactEmail)) problems.contactEmail = EMAIL_MESSAGE;
  if (values.contactPhone && normalizePhone(values.contactPhone) === null) problems.contactPhone = PHONE_MESSAGE;
  if (values.alternatePhone && normalizePhone(values.alternatePhone) === null) problems.alternatePhone = PHONE_MESSAGE;
  const gstin = values.gstin && gstinProblem(values.gstin);
  if (gstin) problems.gstin = gstin;
  if (values.basePin && !isPin(values.basePin)) problems.basePin = PIN_MESSAGE;
  return problems;
}
