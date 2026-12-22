import type { Prisma } from '../generated/prisma/client.js';

/** The requirement columns `requirementFee` prices from. */
export const SELECTION_FEE_SELECT = {
  commercialStatus: true,
  feePaise: true,
  client: { select: { id: true, feePaise: true } },
} satisfies Prisma.RequirementSelect;

/**
 * The fee a requirement is billed at: its own, else the client's (D-038). Its own counts only while its fee override is
 * approved (T-2151, D-2451). The price of a per-selection invoice line and of the same row on Lineups (T-2505, D-22505);
 * set the client's fee in force first (`FeeRevisionsService.applyInForce`).
 */
export function requirementFee(requirement: {
  commercialStatus: Prisma.RequirementGetPayload<{
    select: typeof SELECTION_FEE_SELECT;
  }>['commercialStatus'];
  feePaise: number | null;
  client: { feePaise: number | null };
}): number | null {
  const own =
    requirement.commercialStatus === 'APPROVED' ? requirement.feePaise : null;
  return own ?? requirement.client.feePaise;
}
