import { BASIS_POINTS_MAX, type PayComponentKind } from '@fa/shared';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * What deduction and earning components share (T-505, T-750, D-083): the fields an audit row keeps,
 * the cross-field rules, the audit JSON reader and the advisory lock that keeps the count limit and
 * the from/to chain clean. A component's own service adds only what differs (the yearly ceiling).
 */
export type PayComponentFields = {
  name: string;
  kind: PayComponentKind;
  value: number;
  capPaise: number | null;
  active: boolean;
  sortOrder: number;
};

/** The sentence for a combination of fields that can't work, or null. */
export function payComponentFieldsError(
  fields: Pick<PayComponentFields, 'kind' | 'value' | 'capPaise'>,
): string | null {
  if (fields.kind === 'PERCENT_OF_GROSS' && fields.value > BASIS_POINTS_MAX) {
    return 'A percentage can be at most 100%.';
  }
  if (fields.kind === 'FLAT_PAISE' && fields.capPaise !== null) {
    return 'A cap only applies to a percentage.';
  }
  return null;
}

/** An audit row's JSON back into the shared fields (a key a row lacks gets its default). */
export function parsePayComponentFields(
  json: Prisma.JsonValue,
): PayComponentFields {
  const raw = (json ?? {}) as Partial<PayComponentFields>;
  return {
    name: raw.name ?? '',
    kind: raw.kind ?? 'FLAT_PAISE',
    value: raw.value ?? 0,
    capPaise: raw.capPaise ?? null,
    active: raw.active ?? true,
    sortOrder: raw.sortOrder ?? 0,
  };
}

/** Takes the transaction-scoped lock for one component table of one agency (`key` is the table name). */
export function lockPayComponents(
  tx: Prisma.TransactionClient,
  agencyId: string,
  key:
    | 'deduction_components'
    | 'deduction_overrides'
    | 'earning_components'
    | 'employer_contribution_components',
) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}), hashtext(${agencyId}))`;
}
