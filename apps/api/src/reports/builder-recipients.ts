import { BUILDER_ROLES, type BuilderDataset, type Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { offeredColumns } from './report-builder.js';

/**
 * The roles a saved builder report may be mailed to (T-2300): a role that opens the builder and is offered every saved
 * column of the dataset, custom candidate fields included. The one rule behind the schedule's recipient picker, its
 * save check and the runner's send filter; the shared `canReceiveBuilderReport` is the role-only twin for the web.
 */
export async function builderRecipientRoles(
  db: Pick<PrismaService, 'candidateField'>,
  agencyId: string,
  dataset: BuilderDataset,
  columns: readonly string[],
): Promise<Role[]> {
  const roles: Role[] = [];
  for (const role of BUILDER_ROLES) {
    const offered = await offeredColumns(db, { role, agencyId }, dataset);
    if (columns.every((key) => offered.some((c) => c.key === key))) {
      roles.push(role);
    }
  }
  return roles;
}
