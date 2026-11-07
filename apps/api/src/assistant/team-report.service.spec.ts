import { ServiceUnavailableException } from '@nestjs/common';
import type {
  AssistantFacts,
  FocusFacts,
  TeamNumbers,
} from './assistant-facts.js';
import { NOT_SET_UP } from './assistant.service.js';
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
const attention = { today: '2026-11-01' } as FocusFacts;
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
  const writer = { enabled: true, write } as unknown as PlainWriter;
  const facts = {
    team: vi.fn().mockResolvedValue(team),
    focus: vi.fn().mockResolvedValue(attention),
  };
  return {
    write,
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
  it('is off without a key: 503 before any query or model call', async () => {
    const { service, writer, facts, write } = build();
    (writer as { enabled: boolean }).enabled = false;
    await expect(service.write(user, dto, now)).rejects.toThrow(
      new ServiceUnavailableException(NOT_SET_UP),
    );
    expect(facts.team).not.toHaveBeenCalled();
    expect(facts.focus).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('sends the window, both counts and what needs attention as JSON, and returns the text', async () => {
    const { service, write, facts } = build();
    await expect(service.write(user, dto, now)).resolves.toEqual({
      period: 'WEEK',
      from: '2026-10-26',
      to: '2026-11-01',
      report: 'Submissions rose from 6 to 8.',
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
