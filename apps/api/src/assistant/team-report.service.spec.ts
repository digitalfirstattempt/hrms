import type {
  AssistantFacts,
  FocusFacts,
  TeamNumbers,
} from './assistant-facts.js';
import type { TeamReportDto } from './dto/team-report.dto.js';
import type { PlainWriter } from './plain-writer.js';
import {
  TEAM_REPORT_MAX_LENGTH,
  TeamReportService,
  teamReportPrompt,
} from './team-report.service.js';

const counts = {
  submissions: 8,
  interviews: 5,
  selections: 2,
  joinings: 1,
  successPercent: 12.5,
};
const team: TeamNumbers = {
  period: 'WEEK',
  window: { from: '2026-10-26', to: '2026-11-01' },
  previousWindow: { from: '2026-10-19', to: '2026-10-25' },
  counts,
  previousCounts: { ...counts, submissions: 6 },
};
const attention: FocusFacts = {
  today: '2026-11-01',
  staleSubmissions: { count: 0, notMovedForDays: 7, candidateCodes: [] },
  interviewsLeftToday: 0,
  overdueFollowUps: 0,
  openRequirementsWithNoCandidate: { count: 0, codes: [] },
};
const user = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  role: 'TL' as const,
  reportsToId: 'm1',
};
const dto = { period: 'WEEK' } as TeamReportDto;
const now = new Date('2026-11-01T06:30:00Z');

function build(text = 'Submissions rose from 6 to 8.') {
  const write = vi.fn().mockResolvedValue(text);
  const available = vi.fn().mockResolvedValue(true);
  const writer = { available, write } as unknown as PlainWriter;
  const facts = {
    team: vi.fn().mockResolvedValue(team),
    focus: vi.fn().mockResolvedValue(attention),
  };
  return {
    write,
    available,
    writer,
    facts,
    service: new TeamReportService(facts as unknown as AssistantFacts, writer),
  };
}

describe('teamReportPrompt', () => {
  it('names the role and forbids invented numbers', () => {
    const prompt = teamReportPrompt('MANAGER');
    expect(prompt).toContain('Manager');
    expect(prompt).toMatch(/Never invent a name/);
  });
});

describe('TeamReportService', () => {
  it('is off for the agency: a report from fixed rules over the same counts, no model call', async () => {
    const { service, available, write } = build();
    available.mockResolvedValue(false);
    const res = await service.write(user, dto, now);
    expect(res).toMatchObject({
      period: 'WEEK',
      from: '2026-10-26',
      to: '2026-11-01',
      source: 'RULES',
    });
    expect(res.report).toContain('submissions up from 6 to 8');
    expect(res.report).toContain('joinings stayed flat at 1');
    expect(res.report).toContain('Joinings were 12.5% of submissions.');
    expect(write).not.toHaveBeenCalled();
  });

  it('sends the window, both counts and what needs attention as JSON, and returns the text', async () => {
    const { service, write, facts } = build();
    await expect(service.write(user, dto, now)).resolves.toEqual({
      period: 'WEEK',
      from: '2026-10-26',
      to: '2026-11-01',
      report: 'Submissions rose from 6 to 8.',
      source: 'AI',
    });
    expect(facts.team).toHaveBeenCalledWith(user, 'WEEK', now);
    const request = write.mock.calls[0]?.[0] as {
      prompt: string;
      userId: string;
    };
    expect(JSON.parse(request.prompt)).toEqual({
      periodName: 'This week',
      window: team.window,
      counts: team.counts,
      previousWindow: team.previousWindow,
      previousCounts: team.previousCounts,
      needsAttentionToday: attention,
    });
    expect(request.userId).toBe('u1');
  });

  it('cuts a report that passes the longest', async () => {
    const { service } = build('x'.repeat(TEAM_REPORT_MAX_LENGTH + 100));
    const { report } = await service.write(user, dto, now);
    expect(report).toHaveLength(TEAM_REPORT_MAX_LENGTH);
  });
});
