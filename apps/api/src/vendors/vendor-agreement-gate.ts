import { ConflictException } from '@nestjs/common';
import {
  VENDOR_AGREEMENT_DEFAULT_VERSION,
  VENDOR_AGREEMENT_REQUIRED,
  type VendorAgreementState,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

type Db = Pick<
  Prisma.TransactionClient,
  'vendorAgreementTerm' | 'vendorAgreementAcceptance'
>;

export type VendorAgreementStatus = {
  /** Highest version the vendor accepted, or null when it never accepted one. */
  acceptedVersion: number | null;
  /** The version in force. */
  currentVersion: number;
  /** True when the vendor accepted the version in force. */
  accepted: boolean;
  /** Active, Acceptance pending (never accepted) or Re-acceptance pending (accepted an older version). */
  state: VendorAgreementState;
};

/** The one place the state is derived from the two versions (T-1742). */
export function agreementState(
  acceptedVersion: number | null,
  currentVersion: number,
): VendorAgreementState {
  if (acceptedVersion === null) return 'ACCEPTANCE_PENDING';
  return acceptedVersion >= currentVersion ? 'ACTIVE' : 'REACCEPTANCE_PENDING';
}

/** The state of each vendor on a page in two queries, so a list never asks once per row (T-1742). */
export async function vendorAgreementStates(
  db: Pick<
    Prisma.TransactionClient,
    'vendorAgreementTerm' | 'vendorAgreementAcceptance'
  >,
  vendorIds: string[],
): Promise<Map<string, VendorAgreementState>> {
  const [term, rows] = await Promise.all([
    db.vendorAgreementTerm.findFirst({
      orderBy: { version: 'desc' },
      select: { version: true },
    }),
    db.vendorAgreementAcceptance.groupBy({
      by: ['vendorId'],
      where: { vendorId: { in: vendorIds } },
      _max: { version: true },
    }),
  ]);
  const currentVersion = term?.version ?? VENDOR_AGREEMENT_DEFAULT_VERSION;
  const latest = new Map(rows.map((r) => [r.vendorId, r._max.version]));
  return new Map(
    vendorIds.map((id) => [
      id,
      agreementState(latest.get(id) ?? null, currentVersion),
    ]),
  );
}

/**
 * Where a vendor stands on the agreement in force (T-1717, D-1710). A vendor with no acceptance (approved before
 * T-1652, or added by `POST /vendors`) and one that accepted an older version are both not accepted.
 */
export async function vendorAgreementStatus(
  db: Db,
  vendorId: string,
): Promise<VendorAgreementStatus> {
  const [term, accepted] = await Promise.all([
    db.vendorAgreementTerm.findFirst({
      orderBy: { version: 'desc' },
      select: { version: true },
    }),
    db.vendorAgreementAcceptance.findFirst({
      where: { vendorId },
      orderBy: { version: 'desc' },
      select: { version: true },
    }),
  ]);
  const currentVersion = term?.version ?? VENDOR_AGREEMENT_DEFAULT_VERSION;
  const acceptedVersion = accepted?.version ?? null;
  return {
    acceptedVersion,
    currentVersion,
    accepted: acceptedVersion !== null && acceptedVersion >= currentVersion,
    state: agreementState(acceptedVersion, currentVersion),
  };
}

/** Throws 409 unless the vendor accepted the version in force. The one gate; call it, never re-derive it. */
export async function assertVendorAgreementCurrent(
  db: Db,
  vendorId: string,
): Promise<void> {
  const status = await vendorAgreementStatus(db, vendorId);
  if (!status.accepted) throw new ConflictException(VENDOR_AGREEMENT_REQUIRED);
}
