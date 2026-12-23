import { readCustomValues } from '../custom-fields/custom-fields.js';
import { shownCustomValues } from '../custom-fields/application-fields.js';
import { hiddenFieldIds } from '../custom-fields/custom-fields.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PartnerCandidateDetails } from './dto/submission.response.js';

/**
 * The candidate profile the Partner applications list shows (T-2481, Book1 Partner application sheet; the
 * phone since T-2502, so the recruiter put on the job can call the candidate): phone, location,
 * qualification, industry, experience, current company and CTC. Read apart from the submission select, which every submission
 * response shares (more candidate columns there would ride on every list, and its type is already near the API
 * typecheck's heap limit). Bounded by the page: one read by the ids of rows already read in scope, none for an empty
 * page. Custom values (T-2511) leave out the fields hidden from the caller's role.
 */
export async function partnerCandidateDetails(
  db: PrismaService,
  caller: Pick<SessionUser, 'agencyId' | 'role'>,
  rows: { id: string }[],
): Promise<Map<string, PartnerCandidateDetails>> {
  if (rows.length === 0) return new Map();
  const found = await db.submission.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
    select: {
      id: true,
      candidate: {
        select: {
          phone: true,
          currentLocation: true,
          education: true,
          sector: true,
          experienceMonths: true,
          currentCompany: true,
          currentCtcPaise: true,
          customFields: true,
        },
      },
    },
  });
  const answered = found.some(
    ({ candidate }) =>
      Object.keys(readCustomValues(candidate.customFields)).length > 0,
  );
  const hidden = answered
    ? await hiddenFieldIds(db, caller.agencyId, caller.role, 'CANDIDATE')
    : new Set<string>();
  return new Map(
    found.map(({ id, candidate }) => [
      id,
      {
        phone: candidate.phone,
        location: candidate.currentLocation,
        qualification: candidate.education,
        industry: candidate.sector,
        experienceMonths: candidate.experienceMonths,
        currentCompany: candidate.currentCompany,
        currentCtcPaise: candidate.currentCtcPaise,
        customFields: shownCustomValues(candidate.customFields, hidden),
      },
    ]),
  );
}
