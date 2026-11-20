/**
 * The company settings change trail (T-2210, NEW-013, D-22210): which fields a write changed, with the value before and
 * after. Every field is kept in clear except the bank account number, which is kept masked to its last four digits on
 * both sides. Pure, so the rule is tested on its own.
 */

/** The stored fields the trail follows, in form order, with the label the Audit Center and the trail show. */
export const COMPANY_SETTINGS_TRAIL_FIELDS = {
  gstin: 'GSTIN',
  state: 'State',
  legalName: 'Legal name',
  address: 'Address',
  bankHolder: 'Account holder',
  bankName: 'Bank name',
  bankBranch: 'Bank branch',
  bankAccountNumber: 'Bank account number',
  bankIfsc: 'IFSC',
  sacCode: 'HSN/SAC',
  terms: 'Terms',
  signatoryName: 'Signatory name',
  signatoryTitle: 'Signatory title',
} as const;

export type CompanySettingsTrailField =
  keyof typeof COMPANY_SETTINGS_TRAIL_FIELDS;

export const COMPANY_SETTINGS_TRAIL_FIELD_KEYS = Object.keys(
  COMPANY_SETTINGS_TRAIL_FIELDS,
) as CompanySettingsTrailField[];

/** One field a write changed, as stored in `company_settings_changes.changes`. */
export type CompanySettingsFieldChange = {
  field: CompanySettingsTrailField;
  from: string | null;
  to: string | null;
};

type Values = Partial<Record<CompanySettingsTrailField, string | null>>;

/** `****6789`: the last four digits of a bank account number, the rest hidden (D-22210). */
export function maskAccountNumber(value: string | null): string | null {
  if (value === null) return null;
  return `****${value.slice(-4)}`;
}

function kept(
  field: CompanySettingsTrailField,
  value: string | null,
): string | null {
  return field === 'bankAccountNumber' ? maskAccountNumber(value) : value;
}

/**
 * The fields `next` changes against `before` (null when the row does not exist yet), in form order. A field `next`
 * leaves `undefined` is not written, so it is not a change. The bank account number is compared in clear (a new
 * number with the same last four digits is still a change) and kept masked.
 */
export function companySettingsChanges(
  before: Values | null,
  next: Values,
): CompanySettingsFieldChange[] {
  const changes: CompanySettingsFieldChange[] = [];
  for (const field of COMPANY_SETTINGS_TRAIL_FIELD_KEYS) {
    const to = next[field];
    if (to === undefined) continue;
    const from = before?.[field] ?? null;
    if (from === to) continue;
    changes.push({ field, from: kept(field, from), to: kept(field, to) });
  }
  return changes;
}

/** A stored `changes` value read back; anything that is not a known field change is skipped. */
export function parseCompanySettingsChanges(
  value: unknown,
): CompanySettingsFieldChange[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const { field, from, to } = item as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    return typeof field === 'string' &&
      Object.hasOwn(COMPANY_SETTINGS_TRAIL_FIELDS, field)
      ? [
          {
            field: field as CompanySettingsTrailField,
            from: text(from),
            to: text(to),
          },
        ]
      : [];
  });
}
