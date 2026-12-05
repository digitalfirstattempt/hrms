import { EMAIL_MESSAGE, isEmail, normalizePhone, PHONE_MESSAGE } from "@fa/shared";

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
