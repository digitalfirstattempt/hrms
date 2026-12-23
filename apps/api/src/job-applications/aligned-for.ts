import { inAgency } from '../common/agency.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** A job with its client, as "Aligned for" shows it. */
export type AlignedJob = {
  id: string;
  code: number;
  title: string;
  client: { id: string; name: string };
};

/** What decides the job an application is aligned for. */
export type AlignableRow = {
  createdAt: Date;
  candidate: { id: string } | null;
};

type NewestSubmission = { createdAt: Date; job: AlignedJob };

/**
 * The newest live submission of each candidate the rows are linked to (T-2510, D-22510), by candidate id. One read
 * bounded by the page's candidates, none when no row is converted. Both the candidate and the job's client must be in
 * the caller's agency; no narrower scope, because everyone who reads an application sees where it is aligned (D-22472).
 */
export async function newestAlignments(
  db: Pick<PrismaService, 'submission'>,
  caller: { agencyId: string },
  rows: readonly AlignableRow[],
): Promise<Map<string, NewestSubmission>> {
  const candidateIds = [
    ...new Set(
      rows.flatMap((row) => (row.candidate ? [row.candidate.id] : [])),
    ),
  ];
  if (candidateIds.length === 0) return new Map();
  const found = await db.submission.findMany({
    where: {
      AND: [
        { candidateId: { in: candidateIds } },
        LIVE_SUBMISSION,
        { candidate: inAgency(caller) },
        { requirement: { client: inAgency(caller) } },
      ],
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    distinct: ['candidateId'],
    select: {
      candidateId: true,
      createdAt: true,
      requirement: {
        select: {
          id: true,
          code: true,
          title: true,
          client: { select: { id: true, name: true } },
        },
      },
    },
  });
  return new Map(
    found.map((s) => [
      s.candidateId,
      { createdAt: s.createdAt, job: s.requirement },
    ]),
  );
}

/**
 * The job the applicant was last put on after they applied, or null. A linked candidate's older submission is not an
 * alignment of this application. The newest one decides: when even that is older, every other one is too.
 */
export function alignedJobOf(
  row: AlignableRow,
  newest: ReadonlyMap<string, NewestSubmission>,
): AlignedJob | null {
  const latest = row.candidate ? newest.get(row.candidate.id) : undefined;
  return latest && latest.createdAt >= row.createdAt ? latest.job : null;
}
