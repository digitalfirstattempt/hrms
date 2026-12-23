import { CUSTOM_FIELDS_MAX_PER_ENTITY } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { changedFieldIds } from './custom-field-trail.js';
import {
  adoptedCustomValues,
  applyCustomChanges,
  normalizeCustomChanges,
  readCustomValues,
  type CustomValues,
} from './custom-fields.js';
import type { ApplicationFieldResponse } from './dto/application-field.response.js';

/**
 * The live candidate fields of one agency that the Owner put on the application forms (T-2511, D-22511), in the Owner's
 * order: id, label, type and choices, nothing else of the field's settings. The one list the public apply form and the
 * vendor portal ask and check answers against.
 */
export function applicationFields(
  db: Pick<Prisma.TransactionClient, 'customField'>,
  agencyId: string,
): Promise<ApplicationFieldResponse[]> {
  return db.customField.findMany({
    where: {
      agencyId,
      entity: 'CANDIDATE',
      archivedAt: null,
      askOnApplicationForms: true,
    },
    select: { id: true, label: true, type: true, options: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: CUSTOM_FIELDS_MAX_PER_ENTITY,
  });
}

/**
 * The answers of an application form in their stored form, blank ones left out. Checked like a staff form
 * (`normalizeCustomChanges`), against the asked fields only: any other id, an internal field's or another agency's, is the
 * same 400 as a field that does not exist, so it never says which fields an agency keeps.
 */
export async function applicationAnswers(
  db: Pick<Prisma.TransactionClient, 'customField'>,
  agencyId: string,
  input: Record<string, unknown> | null | undefined,
): Promise<CustomValues> {
  if (!input || Object.keys(input).length === 0) return {};
  const fields = await applicationFields(db, agencyId);
  return applyCustomChanges({}, normalizeCustomChanges(fields, input));
}

/**
 * Copies an applicant's answers onto a candidate, only into fields that have no value yet (T-2511), so nothing staff
 * entered is overwritten. The row is locked first, like every write of `candidates.customFields`, and written only inside
 * `scope` and while active; outside them nothing happens. The answers were checked when the form was sent, so they are
 * copied as stored, whoever converts: a role a field is hidden from does not lose the applicant's answer. `actor` gets
 * the `candidate_custom_value_changes` row (field ids, never values); `null` when no member of staff wrote them.
 */
export async function fillEmptyCustomValues(
  tx: Pick<
    Prisma.TransactionClient,
    '$queryRaw' | 'candidate' | 'candidateCustomValueChange'
  >,
  candidateId: string,
  scope: Prisma.CandidateWhereInput,
  answers: Prisma.JsonValue,
  actor: { id: string; agencyId: string } | null,
): Promise<void> {
  const sent = readCustomValues(answers);
  if (Object.keys(sent).length === 0) return;
  const [locked] = await tx.$queryRaw<{ customFields: Prisma.JsonValue }[]>`
    SELECT "customFields" FROM "candidates"
    WHERE "id" = ${candidateId} AND "archivedAt" IS NULL
    FOR UPDATE`;
  if (!locked) return;
  const adopted = adoptedCustomValues(locked.customFields, sent);
  if (Object.keys(adopted).length === 0) return;
  const values = { ...readCustomValues(locked.customFields), ...adopted };
  const { count } = await tx.candidate.updateMany({
    where: { AND: [{ id: candidateId }, scope, { archivedAt: null }] },
    data: { customFields: values },
  });
  if (count === 0 || !actor) return;
  await tx.candidateCustomValueChange.create({
    data: {
      agencyId: actor.agencyId,
      candidateId,
      fieldIds: changedFieldIds(locked.customFields, values),
      changedById: actor.id,
    },
  });
}

/** `stored` as a response shows it to a role: the values of `hidden` fields (`hiddenFieldIds`) left out. */
export function shownCustomValues(
  stored: Prisma.JsonValue,
  hidden: ReadonlySet<string>,
): CustomValues {
  return Object.fromEntries(
    Object.entries(readCustomValues(stored)).filter(([id]) => !hidden.has(id)),
  );
}
