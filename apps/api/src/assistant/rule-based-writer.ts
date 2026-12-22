import { MAX_JOB_DESCRIPTION, MAX_SUGGESTIONS } from '@fa/shared';
import type {
  FocusFacts,
  PipelineCounts,
  TeamNumbers,
} from './assistant-facts.js';
import type { DraftJobDescriptionDto } from './dto/draft-job-description.dto.js';

/**
 * What writes the job description, the "Focus today" items and the team report when AI is off (T-1910, D-1910): fixed
 * wording over the same inputs the model would get. Pure, no model, no throttle slot, no AI quota.
 */

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The job description template: the typed details under the usual headings, with a prompt to fill in what is not known. */
export function templateJobDescription(dto: DraftJobDescriptionDto): string {
  const skills = (dto.skills ?? '')
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
  const lines = [`About the role:`, `We are hiring a ${dto.title}.`];
  if (dto.notes) lines.push(dto.notes);
  lines.push(
    '',
    'Responsibilities:',
    '- Add the main duties of the role here.',
  );
  lines.push('', 'Requirements:');
  if (dto.experience) lines.push(`- Experience: ${dto.experience}`);
  lines.push('- Add the qualification and other requirements here.');
  if (skills.length > 0) {
    lines.push('', 'Skills:', ...skills.map((s) => `- ${s}`));
  }
  return lines.join('\n').slice(0, MAX_JOB_DESCRIPTION);
}

/** Up to five "Focus today" sentences, most urgent first, from the same counts the model would word. */
export function ruleSuggestions(facts: FocusFacts): string[] {
  const items: string[] = [];
  const stale = facts.staleSubmissions;
  if (stale.count > 0) {
    const codes =
      stale.candidateCodes.length > 0
        ? ` (${stale.candidateCodes.join(', ')})`
        : '';
    items.push(
      `Follow up on ${plural(stale.count, 'candidate', 'candidates')} who ${stale.count === 1 ? 'has' : 'have'} not moved for ${plural(stale.notMovedForDays, 'day', 'days')}${codes}.`,
    );
  }
  if (facts.overdueFollowUps > 0) {
    items.push(
      `Clear ${plural(facts.overdueFollowUps, 'overdue follow-up', 'overdue follow-ups')}.`,
    );
  }
  if (facts.interviewsLeftToday > 0) {
    items.push(
      `Prepare for ${plural(facts.interviewsLeftToday, 'interview', 'interviews')} still to come today.`,
    );
  }
  const open = facts.openRequirementsWithNoCandidate;
  if (open.count > 0) {
    const codes = open.codes.length > 0 ? ` (${open.codes.join(', ')})` : '';
    items.push(
      `Find candidates for ${plural(open.count, 'open job', 'open jobs')} with nobody in the pipeline${codes}.`,
    );
  }
  return items.slice(0, MAX_SUGGESTIONS);
}

function movement(label: string, now: number, before: number): string {
  if (now === before) return `${label} stayed flat at ${now}`;
  const way = now > before ? 'up' : 'down';
  return `${label} ${way} from ${before} to ${now}`;
}

function successSentence(c: PipelineCounts): string {
  return c.successPercent === null
    ? 'There were no submissions, so there is no success rate.'
    : `Joinings were ${c.successPercent}% of submissions.`;
}

/** The team report: this window against the one before it, then what needs attention, all from the counts. */
export function ruleTeamReport(
  team: TeamNumbers,
  attention: FocusFacts,
): string {
  const { counts: c, previousCounts: p } = team;
  const lines = [
    `From ${team.window.from} to ${team.window.to}: ${[
      movement('submissions', c.submissions, p.submissions),
      movement('interviews', c.interviews, p.interviews),
      movement('selections', c.selections, p.selections),
      movement('joinings', c.joinings, p.joinings),
    ].join(
      ', ',
    )}, against ${team.previousWindow.from} to ${team.previousWindow.to}.`,
    successSentence(c),
  ];
  const todo = ruleSuggestions(attention);
  lines.push(
    todo.length === 0
      ? 'Nothing needs attention today.'
      : `Needs attention: ${todo.join(' ')}`,
  );
  return lines.join('\n\n');
}
