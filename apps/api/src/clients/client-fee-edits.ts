import type { ClientFeeCtcBasis, ClientSourcingFeeBasis } from '@fa/shared';

/** The informational fee columns of a client record that T-1721 keeps a history of. */
export interface FeeEditFields {
  sourcingFeePaise: number | null;
  sourcingFeeBasisPoints: number | null;
  feeCtcBasis: ClientFeeCtcBasis | null;
  sourcingFeeCtcBasis: ClientSourcingFeeBasis | null;
}

/**
 * The history row for an edit of the sourcing fee or fee basis, or null when neither ended up
 * different (T-1721, D-1721). Both pairs are kept so a row reads as one edit.
 */
export function feeEditOf(before: FeeEditFields, after: FeeEditFields) {
  if (
    before.sourcingFeePaise === after.sourcingFeePaise &&
    before.sourcingFeeBasisPoints === after.sourcingFeeBasisPoints &&
    before.feeCtcBasis === after.feeCtcBasis &&
    before.sourcingFeeCtcBasis === after.sourcingFeeCtcBasis
  ) {
    return null;
  }
  return {
    fromSourcingFeePaise: before.sourcingFeePaise,
    toSourcingFeePaise: after.sourcingFeePaise,
    fromSourcingFeeBasisPoints: before.sourcingFeeBasisPoints,
    toSourcingFeeBasisPoints: after.sourcingFeeBasisPoints,
    fromFeeCtcBasis: before.feeCtcBasis,
    toFeeCtcBasis: after.feeCtcBasis,
    fromSourcingFeeCtcBasis: before.sourcingFeeCtcBasis,
    toSourcingFeeCtcBasis: after.sourcingFeeCtcBasis,
  };
}
