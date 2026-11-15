import { ConflictException } from '@nestjs/common';
import {
  VENDOR_AGREEMENT_DEFAULT_VERSION,
  VENDOR_AGREEMENT_REQUIRED,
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
};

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
