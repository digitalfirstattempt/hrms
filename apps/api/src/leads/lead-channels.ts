import { LEAD_SOURCES, type LeadSource } from '@fa/shared';
import { leadScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  instants,
  pipelineMetrics,
  successPercent,
  type Caller,
  type Db,
  type ReportRange,
} from '../reports/report-metrics.js';
import type {
  LeadChannelCounts,
  LeadChannelRow,
} from './dto/lead-channels.response.js';

/**
 * Per-channel performance over `Lead.source` (T-771, D-102). Every channel counts only leads the
 * caller may see (`leadScope`, in an `AND`), archived leads included: archiving cleans the inbox,
 * it does not undo where the person came from.
 *
 * - Leads: created in the window. Candidates: converted in the window.
 * - Submissions and joinings: `pipelineMetrics` (the Reports code, D-046, D-095) over the
 *   submissions of the candidates those leads became, so the caller's submission scope, the live
 *   rule and the joining rule are the Reports page's own.
 */
export async function channelPerformance(
  db: Db,
  user: Caller,
  range: ReportRange,
): Promise<{ items: LeadChannelRow[]; totals: LeadChannelCounts }> {
  const at = instants(range);
  const scope = leadScope(user);
  const [added, converted] = await Promise.all([
    db.lead.groupBy({
      by: ['source'],
      where: { AND: [scope, { createdAt: at }] },
      _count: { _all: true },
    }),
    db.lead.groupBy({
      by: ['source'],
      where: { AND: [scope, { convertedAt: at }] },
      _count: { _all: true },
    }),
  ]);
  const leads = new Map(added.map((r) => [r.source, r._count._all]));
  const candidates = new Map(converted.map((r) => [r.source, r._count._all]));

  const items: LeadChannelRow[] = [];
  for (const source of LEAD_SOURCES) {
    const slice: Prisma.SubmissionWhereInput = {
      candidate: { lead: { AND: [scope, { source }] } },
    };
    const { submissions, joinings } = await pipelineMetrics(
      db,
      user,
      range,
      slice,
    );
    items.push(
      row(source, {
        leads: leads.get(source) ?? 0,
        candidates: candidates.get(source) ?? 0,
        submissions,
        joinings,
      }),
    );
  }
  // A lead has one source and a candidate one lead, so the columns add up exactly.
  const sum = (key: 'leads' | 'candidates' | 'submissions' | 'joinings') =>
    items.reduce((total, item) => total + item[key], 0);
  const totals = counts({
    leads: sum('leads'),
    candidates: sum('candidates'),
    submissions: sum('submissions'),
    joinings: sum('joinings'),
  });
  return { items, totals };
}

type Raw = Omit<LeadChannelCounts, 'successPercent'>;

function counts(raw: Raw): LeadChannelCounts {
  return {
    ...raw,
    successPercent: successPercent({ ...raw, interviews: 0, selections: 0 }),
  };
}

function row(source: LeadSource, raw: Raw): LeadChannelRow {
  return { source, ...counts(raw) };
}
