import {
  registrationDocumentsFor,
  type VendorDocRequestKind,
  type VendorType,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { vendorAgreementStatus } from '../vendors/vendor-agreement-gate.js';
import type { PortalSubmissionCheck } from '../vendors/dto/vendor-verification.response.js';

type Db = Pick<
  Prisma.TransactionClient,
  'vendorDocumentRequest' | 'vendorAgreementTerm' | 'vendorAgreementAcceptance'
>;

/** A request whose file counts as uploaded: sent and waiting, or accepted. A correction asked means it is missing again. */
const READY_STATUSES = ['SUBMITTED', 'ACCEPTED'] as const;

/**
 * What a vendor's Submit for approval still needs (T-2067, D-2290): every registration document its type asks for
 * (`registrationDocumentsFor`, D-2142) with a file sent or accepted, and the agreement in force accepted (D-1710). A
 * document is matched to the vendor's document requests by kind; `OTHER` (the company PAN card) also by its label, as
 * that kind may be asked for more than once. The portal shows this and `submitForApproval` runs it again under the
 * vendor row lock, so the button and the API cannot disagree.
 */
export async function submissionCheck(
  db: Db,
  vendorId: string,
  vendorType: VendorType,
): Promise<PortalSubmissionCheck> {
  const [requests, agreement] = await Promise.all([
    db.vendorDocumentRequest.findMany({
      where: { vendorId, status: { in: [...READY_STATUSES] } },
      select: { kind: true, label: true },
    }),
    vendorAgreementStatus(db, vendorId),
  ]);
  const has = (kind: VendorDocRequestKind, label: string) =>
    requests.some(
      (r) => r.kind === kind && (kind !== 'OTHER' || r.label === label),
    );
  const documents = registrationDocumentsFor(vendorType).map((d) => ({
    label: d.label,
    ready: has(d.kind, d.label),
  }));
  return {
    documents,
    agreementAccepted: agreement.accepted,
    canSubmit: agreement.accepted && documents.every((d) => d.ready),
  };
}
