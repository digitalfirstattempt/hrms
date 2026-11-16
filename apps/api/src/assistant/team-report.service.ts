import { Injectable } from '@nestjs/common';
import { ROLE_LABEL, TEAM_REPORT_PERIOD_LABEL } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { AssistantFacts } from './assistant-facts.js';
import type { TeamReportDto } from './dto/team-report.dto.js';
import type { TeamReportResponse } from './dto/assistant.response.js';
import { PlainWriter } from './plain-writer.js';
import { ruleTeamReport } from './rule-based-writer.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** How long one report may take in all, whatever the provider does. */
export const TEAM_REPORT_DEADLINE_MS = 60_000;
/** Longest report kept, in characters. */
export const TEAM_REPORT_MAX_LENGTH = 1_500;

const REFUSED =
  'The AI service declined to write this report. Try again later.';
const NO_REPORT = 'The AI service wrote no report. Try again.';

/** Standing instructions. The numbers follow as JSON; nothing about the person goes in but their role. */
export function teamReportPrompt(role: Caller['role']): string {
  return [
    `You write a short status report for a ${ROLE_LABEL[role]} at a recruitment agency in India, about the team and clients in their own scope. You are given counts for a window, the same counts for the window before it, and what needs attention now, as JSON.`,
    'Write 3 to 6 sentences: what moved against the earlier window (say up, down or flat with the numbers), what is going well, what needs attention. Name each window by its dates.',
    'Write only from the numbers. Never invent a name, a client, a cause, a target or a number, and never work out a number that is not given. If a count is 0, say so plainly. successPercent is joinings divided by submissions, null when there were no submissions. Joinings are placements dated in the window.',
    'Format: plain text, short paragraphs, no markdown, no heading, no preface, no closing remark. Keep the whole text under 1,200 characters.',
  ].join('\n');
}

/**
 * The team report on Reports (T-810, D-153): a short plain-text summary of the caller's scope for
 * this week or this month. The numbers are the ones Reports and the dashboard show
 * (`AssistantFacts`, run as the signed-in person); the model only words them. Nothing is saved.
 */
@Injectable()
export class TeamReportService {
  constructor(
    private readonly facts: AssistantFacts,
    private readonly writer: PlainWriter,
  ) {}

  async write(
    user: Caller,
    dto: TeamReportDto,
    now = new Date(),
    signal?: AbortSignal,
  ): Promise<TeamReportResponse> {
    const [team, attention, ai] = await Promise.all([
      this.facts.team(user, dto.period, now),
      this.facts.focus(user, now),
      this.writer.available(user.agencyId),
    ]);
    // AI off for the agency, or no key: worded by fixed rules from the same counts (T-1910, D-1910).
    if (!ai) {
      return {
        period: dto.period,
        from: team.window.from,
        to: team.window.to,
        report: ruleTeamReport(team, attention).slice(
          0,
          TEAM_REPORT_MAX_LENGTH,
        ),
        source: 'RULES',
      };
    }
    const text = await this.writer.write({
      userId: user.id,
      agencyId: user.agencyId,
      system: teamReportPrompt(user.role),
      prompt: JSON.stringify({
        periodName: TEAM_REPORT_PERIOD_LABEL[dto.period],
        window: team.window,
        counts: team.counts,
        previousWindow: team.previousWindow,
        previousCounts: team.previousCounts,
        needsAttentionToday: attention,
      }),
      deadlineMs: TEAM_REPORT_DEADLINE_MS,
      signal,
      refused: REFUSED,
      empty: NO_REPORT,
    });
    return {
      period: dto.period,
      from: team.window.from,
      to: team.window.to,
      report: text.slice(0, TEAM_REPORT_MAX_LENGTH),
      source: 'AI',
    };
  }
}
