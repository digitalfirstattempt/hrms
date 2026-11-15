import type { ClientFeeCtcBasis } from '@fa/shared';

/** The two informational fee columns of a client record that T-1721 keeps a history of. */
export interface FeeEditFields {
  sourcingFeePaise: number | null;
  feeCtcBasis: ClientFeeCtcBasis | null;
}

/**
 * The history row for an edit of the sourcing fee or fee basis, or null when neither ended up
 * different (T-1721, D-1721). Both pairs are kept so a row reads as one edit.
 */
export function feeEditOf(before: FeeEditFields, after: FeeEditFields) {
  if (
    before.sourcingFeePaise === after.sourcingFeePaise &&
    before.feeCtcBasis === after.feeCtcBasis
  ) {
    return null;
  }
  return {
    fromSourcingFeePaise: before.sourcingFeePaise,
    toSourcingFeePaise: after.sourcingFeePaise,
    fromFeeCtcBasis: before.feeCtcBasis,
    toFeeCtcBasis: after.feeCtcBasis,
  };
}
