import { CLIENT_COMMERCIAL_FIELDS } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { canonicalJson } from './client-commercial.js';

/** One changed field as the `client_commercial_edits` row stores it: text before and after, null = none. */
export interface CommercialEditRow {
  field: string;
  fromValue: string | null;
  toValue: string | null;
}

/** A list (slabs or instalments) is stored as JSON; it is compared with its keys sorted, as JSONB returns them in its own order. */
const text = (value: unknown): string | null =>
  value === null || value === undefined
    ? null
    : typeof value === 'object'
      ? canonicalJson(value)
      : String(value);

/**
 * The rows for the fields of `before` and `after` that ended different (T-1914, D-1914), in the order of
 * `CLIENT_COMMERCIAL_FIELDS`. `fields` limits the check to the keys the edit could touch; `prefix` names an agreement's.
 */
export function commercialEditRows(
  before: object,
  after: object,
  fields: readonly string[] = CLIENT_COMMERCIAL_FIELDS,
  prefix = '',
): CommercialEditRow[] {
  const rows: CommercialEditRow[] = [];
  const was = before as Record<string, unknown>;
  const now = after as Record<string, unknown>;
  for (const field of fields) {
    const from = text(was[field]);
    const to = text(now[field]);
    if (from !== to) {
      rows.push({ field: `${prefix}${field}`, fromValue: from, toValue: to });
    }
  }
  return rows;
}

/** Why a commercial edit sent an approved client back to pending: the trail row's reason (T-2052, D-2171). */
export const COMMERCIAL_CHANGE_APPROVAL_REASON =
  'Commercial terms changed. Approve the client again.';

/**
 * Writes the before and after rows of a commercial edit (D-1914) and, when the client was approved, sends it back
 * to pending in the same transaction (T-2052, D-2171, Excel FLOW-004): the client's decision columns are cleared and
 * one approval trail row (APPROVED to PENDING) is written, which the edit rows point at, so the approval log holds the
 * field-level diff. Run it under the client's row lock, after the edit. Answers whether the client went back to pending.
 */
export async function writeCommercialEdits(
  tx: Prisma.TransactionClient,
  input: {
    clientId: string;
    rows: CommercialEditRow[];
    reason: string | null;
    changedById: string;
  },
): Promise<boolean> {
  const { clientId, rows, reason, changedById } = input;
  if (rows.length === 0) return false;
  const { count } = await tx.client.updateMany({
    where: { id: clientId, approvalStatus: 'APPROVED' },
    data: {
      approvalStatus: 'PENDING',
      approvalDecidedById: null,
      approvalDecidedAt: null,
      approvalReason: null,
    },
  });
  const approvalChange =
    count === 0
      ? null
      : await tx.clientApprovalChange.create({
          data: {
            clientId,
            fromStatus: 'APPROVED',
            toStatus: 'PENDING',
            reason: COMMERCIAL_CHANGE_APPROVAL_REASON,
            changedById,
          },
          select: { id: true },
        });
  await tx.clientCommercialEdit.createMany({
    data: rows.map((row) => ({
      clientId,
      ...row,
      reason,
      changedById,
      approvalChangeId: approvalChange?.id ?? null,
    })),
  });
  return approvalChange !== null;
}
