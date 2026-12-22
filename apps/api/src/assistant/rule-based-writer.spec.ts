import { MAX_JOB_DESCRIPTION, MAX_SUGGESTIONS } from '@fa/shared';
import type { FocusFacts, TeamNumbers } from './assistant-facts.js';
import {
  ruleSuggestions,
  ruleTeamReport,
  templateJobDescription,
} from './rule-based-writer.js';

const quiet: FocusFacts = {
  today: '2026-12-06',
  staleSubmissions: { count: 0, notMovedForDays: 7, candidateCodes: [] },
  interviewsLeftToday: 0,
  overdueFollowUps: 0,
  openRequirementsWithNoCandidate: { count: 0, codes: [] },
};

const busy: FocusFacts = {
  today: '2026-12-06',
  staleSubmissions: {
    count: 3,
    notMovedForDays: 7,
    candidateCodes: ['CAND-0001'],
  },
  interviewsLeftToday: 2,
  overdueFollowUps: 4,
  openRequirementsWithNoCandidate: {
    count: 2,
    codes: ['REQ-0001', 'REQ-0002'],
  },
};

describe('templateJobDescription', () => {
  it('writes the headings and prompts when only a title is given', () => {
    expect(templateJobDescription({ title: 'Recruiter' })).toBe(
      [
        'About the role:',
        'We are hiring a Recruiter.',
        '',
        'Responsibilities:',
        '- Add the main duties of the role here.',
        '',
        'Requirements:',
        '- Add the qualification and other requirements here.',
      ].join('\n'),
    );
  });

  it('puts the experience line right before the qualification prompt', () => {
    const text = templateJobDescription({
      title: 'Recruiter',
      experience: '3 years',
    });
    expect(text).toContain(
      '- Experience: 3 years\n- Add the qualification and other requirements here.',
    );
  });

  it('treats null experience, notes and skills like absent ones', () => {
    const text = templateJobDescription({
      title: 'Recruiter',
      experience: null,
      notes: null,
      skills: null,
    });
    expect(text).not.toContain('Experience');
    expect(text).not.toContain('Skills:');
  });

  it('puts the notes right after the hiring line', () => {
    const lines = templateJobDescription({
      title: 'Recruiter',
      notes: 'Night shifts',
    }).split('\n');
    expect(lines.slice(0, 3)).toEqual([
      'About the role:',
      'We are hiring a Recruiter.',
      'Night shifts',
    ]);
  });

  it('splits skills on commas and newlines, trims and drops empties', () => {
    const text = templateJobDescription({
      title: 'Recruiter',
      skills: 'Excel, , SQL\nPython,',
    });
    expect(text.endsWith('\n\nSkills:\n- Excel\n- SQL\n- Python')).toBe(true);
  });

  it('adds no Skills heading when every skill is blank', () => {
    const text = templateJobDescription({
      title: 'Recruiter',
      skills: ' , \n ,',
    });
    expect(text).not.toContain('Skills:');
  });

  it('keeps a semicolon list as one bullet', () => {
    const text = templateJobDescription({
      title: 'Recruiter',
      skills: 'Excel; SQL',
    });
    expect(text).toContain('Skills:\n- Excel; SQL');
  });

  it('cuts the text to the maximum length', () => {
    const text = templateJobDescription({
      title: 'Recruiter',
      notes: 'n'.repeat(MAX_JOB_DESCRIPTION + 50),
    });
    expect(text).toHaveLength(MAX_JOB_DESCRIPTION);
  });
});

describe('ruleSuggestions', () => {
  it('is empty when every count is zero', () => {
    expect(ruleSuggestions(quiet)).toEqual([]);
  });

  it('words each rule in urgency order, with codes in parentheses', () => {
    expect(ruleSuggestions(busy)).toEqual([
      'Follow up on 3 candidates who have not moved for 7 days (CAND-0001).',
      'Clear 4 overdue follow-ups.',
      'Prepare for 2 interviews still to come today.',
      'Find candidates for 2 open jobs with nobody in the pipeline (REQ-0001, REQ-0002).',
    ]);
  });

  it('uses singular wording for a count of one', () => {
    const out = ruleSuggestions({
      ...quiet,
      overdueFollowUps: 1,
      interviewsLeftToday: 1,
      openRequirementsWithNoCandidate: { count: 1, codes: [] },
    });
    expect(out).toEqual([
      'Clear 1 overdue follow-up.',
      'Prepare for 1 interview still to come today.',
      'Find candidates for 1 open job with nobody in the pipeline.',
    ]);
  });

  it('says "has not moved" for one stale candidate', () => {
    const out = ruleSuggestions({
      ...quiet,
      staleSubmissions: { count: 1, notMovedForDays: 7, candidateCodes: [] },
    });
    expect(out).toEqual([
      'Follow up on 1 candidate who has not moved for 7 days.',
    ]);
  });

  it('says "1 day" when the stale window is one day', () => {
    const out = ruleSuggestions({
      ...quiet,
      staleSubmissions: { count: 2, notMovedForDays: 1, candidateCodes: [] },
    });
    expect(out).toEqual([
      'Follow up on 2 candidates who have not moved for 1 day.',
    ]);
  });

  it('leaves out the parentheses when there are no codes', () => {
    const out = ruleSuggestions({
      ...quiet,
      staleSubmissions: { count: 2, notMovedForDays: 7, candidateCodes: [] },
    });
    expect(out[0]).not.toContain('(');
  });

  it('never returns more than the maximum', () => {
    expect(ruleSuggestions(busy).length).toBe(Math.min(4, MAX_SUGGESTIONS));
  });
});

const team: TeamNumbers = {
  period: 'WEEK',
  window: { from: '2026-11-01', to: '2026-11-30' },
  previousWindow: { from: '2026-10-01', to: '2026-10-31' },
  counts: {
    submissions: 5,
    interviews: 3,
    selections: 2,
    joinings: 1,
    successPercent: 20,
  },
  previousCounts: {
    submissions: 3,
    interviews: 3,
    selections: 4,
    joinings: 1,
    successPercent: 33,
  },
} as TeamNumbers;

describe('ruleTeamReport', () => {
  it('compares each count with the previous window and names both windows', () => {
    const [first, second, third] = ruleTeamReport(team, quiet).split('\n\n');
    expect(first).toBe(
      'From 2026-11-01 to 2026-11-30: submissions up from 3 to 5, interviews stayed flat at 3, selections down from 4 to 2, joinings stayed flat at 1, against 2026-10-01 to 2026-10-31.',
    );
    expect(second).toBe('Joinings were 20% of submissions.');
    expect(third).toBe('Nothing needs attention today.');
  });

  it('says there is no success rate when nothing was submitted', () => {
    const out = ruleTeamReport(
      { ...team, counts: { ...team.counts, successPercent: null } },
      quiet,
    );
    expect(out).toContain(
      'There were no submissions, so there is no success rate.',
    );
  });

  it('treats a zero success rate as a number, not as absent', () => {
    const out = ruleTeamReport(
      { ...team, counts: { ...team.counts, successPercent: 0 } },
      quiet,
    );
    expect(out).toContain('Joinings were 0% of submissions.');
  });

  it('joins the attention items after one label', () => {
    const last = ruleTeamReport(team, {
      ...quiet,
      overdueFollowUps: 2,
      interviewsLeftToday: 1,
    })
      .split('\n\n')
      .at(-1);
    expect(last).toBe(
      'Needs attention: Clear 2 overdue follow-ups. Prepare for 1 interview still to come today.',
    );
  });
});

describe('templateJobDescription edge cases (r2-22)', () => {
  it('adds no Skills heading for an empty skills string', () => {
    const text = templateJobDescription({ title: 'Recruiter', skills: '' });
    expect(text).not.toContain('Skills:');
  });

  it('adds no Experience line for an empty experience string', () => {
    const text = templateJobDescription({ title: 'Recruiter', experience: '' });
    expect(text).not.toContain('- Experience:');
  });

  it('adds no notes line for an empty notes string', () => {
    const lines = templateJobDescription({
      title: 'Recruiter',
      notes: '',
    }).split('\n');
    expect(lines.slice(0, 3)).toEqual([
      'About the role:',
      'We are hiring a Recruiter.',
      '',
    ]);
  });

  it('keeps every character when the text is exactly the maximum length', () => {
    const base = templateJobDescription({ title: 'Recruiter', notes: 'x' });
    const fill = MAX_JOB_DESCRIPTION - base.length + 1;
    const text = templateJobDescription({
      title: 'Recruiter',
      notes: 'n'.repeat(fill),
    });
    expect(text).toHaveLength(MAX_JOB_DESCRIPTION);
    expect(text).toContain(
      'Add the qualification and other requirements here.',
    );
  });

  it('cuts one character over the maximum, taking it off the end', () => {
    const base = templateJobDescription({ title: 'Recruiter', notes: 'x' });
    const fill = MAX_JOB_DESCRIPTION - base.length + 2;
    const text = templateJobDescription({
      title: 'Recruiter',
      notes: 'n'.repeat(fill),
    });
    expect(text).toHaveLength(MAX_JOB_DESCRIPTION);
    expect(text.endsWith('here.')).toBe(false);
  });

  it('splits skills on a Windows line break without leaving a carriage return', () => {
    const text = templateJobDescription({
      title: 'Recruiter',
      skills: 'Excel\r\nSQL',
    });
    expect(text.endsWith('Skills:\n- Excel\n- SQL')).toBe(true);
  });
});

describe('ruleTeamReport movement edge cases (r2-22)', () => {
  it('says up from 0 when the previous window had none', () => {
    const out = ruleTeamReport(
      {
        ...team,
        counts: { ...team.counts, submissions: 3 },
        previousCounts: { ...team.previousCounts, submissions: 0 },
      },
      quiet,
    );
    expect(out.split('\n\n')[0]).toContain('submissions up from 0 to 3');
  });

  it('says down to 0 when this window had none', () => {
    const out = ruleTeamReport(
      {
        ...team,
        counts: { ...team.counts, interviews: 0 },
        previousCounts: { ...team.previousCounts, interviews: 2 },
      },
      quiet,
    );
    expect(out.split('\n\n')[0]).toContain('interviews down from 2 to 0');
  });

  it('says flat at 0 when both windows are empty', () => {
    const zero = { submissions: 0, interviews: 0, selections: 0, joinings: 0 };
    const out = ruleTeamReport(
      {
        ...team,
        counts: { ...team.counts, ...zero, successPercent: null },
        previousCounts: { ...team.previousCounts, ...zero },
      },
      quiet,
    );
    expect(out).toContain(
      'submissions stayed flat at 0, interviews stayed flat at 0, selections stayed flat at 0, joinings stayed flat at 0',
    );
  });

  it('puts the previous window at the end of the first sentence', () => {
    const first = ruleTeamReport(team, busy).split('\n\n')[0];
    expect(first.endsWith('against 2026-10-01 to 2026-10-31.')).toBe(true);
  });
});

describe('ruleSuggestions cap (r2-22)', () => {
  afterEach(() => {
    vi.doUnmock('@fa/shared');
    vi.resetModules();
  });

  it('cuts to the maximum, keeping the most urgent items first', async () => {
    vi.resetModules();
    vi.doMock('@fa/shared', async (original) => ({
      ...(await original<typeof import('@fa/shared')>()),
      MAX_SUGGESTIONS: 2,
    }));
    const mod = await import('./rule-based-writer.js');
    expect(mod.ruleSuggestions(busy)).toEqual([
      'Follow up on 3 candidates who have not moved for 7 days (CAND-0001).',
      'Clear 4 overdue follow-ups.',
    ]);
  });

  it('returns exactly the maximum when every rule fires and the maximum is below the count', async () => {
    vi.resetModules();
    vi.doMock('@fa/shared', async (original) => ({
      ...(await original<typeof import('@fa/shared')>()),
      MAX_SUGGESTIONS: 1,
    }));
    const mod = await import('./rule-based-writer.js');
    expect(mod.ruleSuggestions(busy)).toHaveLength(1);
    expect(mod.ruleSuggestions(quiet)).toEqual([]);
  });
});
