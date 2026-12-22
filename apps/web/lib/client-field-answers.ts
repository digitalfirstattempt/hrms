import { clientFieldAnswer, clientFieldAnswerProblems, clientFieldInvalidSentence, type ClientCustomFieldRule } from "@fa/shared";

/**
 * One sentence per client field that blocks the put-forward (T-2457, D-22457): a required field with no answer, or an
 * answer that does not fit its type (the shared check the API runs). Staff put-forward and the vendor portal (T-2457a) share it. Empty when nothing blocks.
 */
export function clientFieldErrors(fields: readonly ClientCustomFieldRule[], answers: Readonly<Record<string, string>>): Record<string, string> {
  const { missing, invalid } = clientFieldAnswerProblems(fields, answers);
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (missing.includes(field.id)) errors[field.id] = `Answer "${field.label}".`;
    else if (invalid.includes(field.id)) errors[field.id] = clientFieldInvalidSentence(fields, [field.id]) ?? "";
  }
  return errors;
}

/**
 * The `clientFieldAnswers` of `POST /submissions` and of the vendor portal's put-forward: the trimmed answers to this client's fields only (a field of a requirement
 * picked earlier is dropped), or `undefined` when nothing is answered.
 */
export function clientAnswersBody(fields: readonly ClientCustomFieldRule[], answers: Readonly<Record<string, string>>): Record<string, string> | undefined {
  const body: Record<string, string> = {};
  for (const field of fields) {
    const value = clientFieldAnswer(answers, field.id);
    if (value !== null) body[field.id] = value;
  }
  return Object.keys(body).length > 0 ? body : undefined;
}
