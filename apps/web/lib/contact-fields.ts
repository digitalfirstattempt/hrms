import { EMAIL_MESSAGE, gstinProblem, isEmail, isPan, normalizePhone, PAN_MESSAGE, PHONE_MESSAGE } from "@fa/shared";

type ContactValues = { phone: string; email: string };

/**
 * What is wrong with a client contact's phone and email, by input name (T-2441, D-22441): the shared Indian mobile and
 * email rules the API checks. Empty is fine (both optional). On edit (`saved` given) a value left as it was saved is not
 * checked, because it is not sent: a landline saved before the rule stays until someone changes it.
 */
export function contactFieldProblems(values: ContactValues, saved?: { phone: string | null; email: string | null }): Partial<Record<keyof ContactValues, string>> {
  const problems: Partial<Record<keyof ContactValues, string>> = {};
  const { phone, email } = contactChanges(values, saved);
  if (phone && normalizePhone(phone) === null) problems.phone = PHONE_MESSAGE;
  if (email && !isEmail(email)) problems.email = EMAIL_MESSAGE;
  return problems;
}

/**
 * The phone and email to send: both on create; on edit only the ones that differ from what is saved (`null` clears).
 * A key left out of the result leaves the saved value as it is.
 */
export function contactChanges(values: ContactValues, saved?: { phone: string | null; email: string | null }): { phone?: string | null; email?: string | null } {
  const out: { phone?: string | null; email?: string | null } = {};
  if (!saved || values.phone !== (saved.phone ?? "")) out.phone = values.phone || null;
  if (!saved || values.email !== (saved.email ?? "")) out.email = values.email || null;
  return out;
}

/**
 * What is wrong with a typed GSTIN on a form whose API replaces the whole record (T-2441b), and the GSTIN to send. One
 * that equals `saved` (capitals and outer spaces aside) is sent as stored and not checked, so a value saved before the
 * rule never blocks the form; anything else is checked with the shared rule and sent in capitals.
 */
export function gstinField(typed: string, saved: string | null): { gstin: string; problem: string | null } {
  const gstin = typed.trim().toUpperCase();
  if (saved !== null && gstin === saved.trim().toUpperCase()) return { gstin: saved, problem: null };
  return { gstin, problem: gstinProblem(gstin) };
}

/** The keys of the tax numbers an identity form may ask for. */
type TaxNumberKey = "pan" | "companyPan" | "gstin";

/**
 * What is wrong with the tax numbers typed in an identity form, by input name (T-2441b). The API drops spaces and dashes
 * from these before it checks them, so this does too. An empty one is fine: it keeps the stored number.
 */
export function taxNumberProblems(values: Partial<Record<TaxNumberKey, string | null>>): Partial<Record<TaxNumberKey, string>> {
  const problems: Partial<Record<TaxNumberKey, string>> = {};
  const compact = (value: string) => value.replace(/[\s-]/g, "");
  if (values.pan && !isPan(compact(values.pan))) problems.pan = PAN_MESSAGE;
  if (values.companyPan && !isPan(compact(values.companyPan))) problems.companyPan = PAN_MESSAGE;
  const gstinWrong = values.gstin ? gstinProblem(compact(values.gstin)) : null;
  if (gstinWrong) problems.gstin = gstinWrong;
  return problems;
}
