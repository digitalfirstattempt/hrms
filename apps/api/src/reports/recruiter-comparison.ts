import { NotFoundException } from '@nestjs/common';
import { monthEndOf, toDbDate } from '../common/date-only.js';
import type {
  CompareRecruiterPage,
  RecruiterComparisonRow,
} from './dto/compare.response.js';
import { recruitersWhere } from './report-defs.js';
import {
  percentOf,
  pipelineMetrics,
  successPercent,
  type Caller,
  type Db,
  type ReportRange,
} from './report-metrics.js';

/**
 * The recruiters the caller may compare, by name: the same people as the Recruiter report's rows
 * (`recruitersWhere`: active recruiters in the caller's `peopleScope`).
 */
export async function comparableRecruiters(
  db: Db,
  user: Caller,
  query: { q?: string },
  page: { skip: number; take: number },
): Promise<Pick<CompareRecruiterPage, 'items' | 'total'>> {
  const where = recruitersWhere(user, query);
  const [rows, total] = await Promise.all([
    db.user.findMany({
      where,
      select: { id: true, name: true, reportsTo: { select: { name: true } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      ...page,
    }),
    db.user.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      name: r.name,
      teamLead: r.reportsTo?.name ?? null,
    })),
    total,
  };
}

/** The India days of `month` (`YYYY-MM`), both ends included: the window of the Recruiter report for it. */
export function monthWindow(month: string): ReportRange {
  const from = `${month}-01`;
  return { from, to: monthEndOf(from) };
}

/**
 * Puts the recruiters `ids` side by side for `month` (`YYYY-MM`). Each one is found inside the
 * caller's scope first and a missing one is a 404 for the whole request, so the answer never says
 * whether someone outside the scope exists. The counts are `pipelineMetrics` over the month with
 * the row's own slice, exactly what the Recruiter report counts for the same days.
 */
export async function compareRecruiters(
  db: Db,
  user: Caller,
  ids: string[],
  month: string,
): Promise<RecruiterComparisonRow[]> {
  const range = monthWindow(month);
  const people = await db.user.findMany({
    where: { AND: [recruitersWhere(user, {}), { id: { in: ids } }] },
    select: { id: true, name: true, reportsTo: { select: { name: true } } },
  });
  if (people.length !== ids.length) {
    throw new NotFoundException('One of these recruiters was not found.');
  }
  const [counted, targets] = await Promise.all([
    Promise.all(
      people.map(async (person) => ({
        person,
        metrics: await pipelineMetrics(db, user, range, { ownerId: person.id }),
      })),
    ),
    db.performanceTarget.findMany({
      where: { userId: { in: ids }, month: toDbDate(range.from) },
      select: { userId: true, submissionsTarget: true, joiningsTarget: true },
    }),
  ]);
  const targetOf = new Map(targets.map((t) => [t.userId, t]));
  const rowOf = new Map(
    counted.map(({ person, metrics }): [string, RecruiterComparisonRow] => {
      const submissionsTarget = targetOf.get(person.id)?.submissionsTarget ?? 0;
      const joiningsTarget = targetOf.get(person.id)?.joiningsTarget ?? 0;
      return [
        person.id,
        {
          id: person.id,
          name: person.name,
          teamLead: person.reportsTo?.name ?? null,
          ...metrics,
          successPercent: successPercent(metrics),
          submissionsTarget,
          joiningsTarget,
          submissionsTargetPercent: percentOf(
            metrics.submissions,
            submissionsTarget,
          ),
          joiningsTargetPercent: percentOf(metrics.joinings, joiningsTarget),
        },
      ];
    }),
  );
  return ids.flatMap((id) => rowOf.get(id) ?? []);
}
