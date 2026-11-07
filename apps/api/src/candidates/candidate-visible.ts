import { NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { candidateScope, candidateWriteScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

export const NO_CANDIDATE = 'This candidate was not found.';

/**
 * 404 unless the candidate is in the caller's scope (and, for a write, not archived). The notes
 * and the history read the candidate through it, so out of scope looks like missing for both.
 * A write (`forWrite`) is held to `candidateWriteScope`, never the wider record scope (T-865, D-591).
 */
export async function assertCandidateVisible(
  prisma: PrismaService,
  caller: Caller,
  candidateId: string,
  forWrite: boolean,
): Promise<void> {
  const row = await prisma.candidate.findFirst({
    where: {
      AND: [
        { id: candidateId },
        forWrite ? candidateWriteScope(caller) : candidateScope(caller),
        forWrite ? { archivedAt: null } : {},
      ],
    },
    select: { id: true },
  });
  if (!row) throw new NotFoundException(NO_CANDIDATE);
}
