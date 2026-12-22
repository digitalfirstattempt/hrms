import { MAX_SUGGESTIONS } from '@fa/shared';
import type { AssistantFacts, FocusFacts } from './assistant-facts.js';
import type { PlainWriter } from './plain-writer.js';
import {
  MAX_CACHED_USERS,
  SUGGESTION_MAX_LENGTH,
  SuggestionsService,
  parseSuggestions,
  suggestionsPrompt,
} from './suggestions.service.js';

const busy: FocusFacts = {
  today: '2026-11-01',
  staleSubmissions: {
    count: 3,
    notMovedForDays: 7,
    candidateCodes: ['CAND-0001'],
  },
  interviewsLeftToday: 2,
  overdueFollowUps: 0,
  openRequirementsWithNoCandidate: { count: 1, codes: ['REQ-0002'] },
};
const quiet: FocusFacts = {
  today: '2026-11-01',
  staleSubmissions: { count: 0, notMovedForDays: 7, candidateCodes: [] },
  interviewsLeftToday: 0,
  overdueFollowUps: 0,
  openRequirementsWithNoCandidate: { count: 0, codes: [] },
};
const user = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  role: 'MANAGER' as const,
  reportsToId: null,
};
const noon = new Date('2026-11-01T06:30:00Z');

function build(
  facts: FocusFacts = busy,
  text = '- Clear the 3 stale submissions.\n- Prepare for 2 interviews.',
) {
  const focus = vi.fn().mockResolvedValue(facts);
  const write = vi.fn().mockResolvedValue(text);
  const available = vi.fn().mockResolvedValue(true);
  const writer = { available, write } as unknown as PlainWriter;
  return {
    focus,
    write,
    available,
    writer,
    service: new SuggestionsService(
      { focus } as unknown as AssistantFacts,
      writer,
    ),
  };
}

describe('parseSuggestions', () => {
  it('strips bullets and numbers, drops empty lines and keeps five', () => {
    expect(
      parseSuggestions('- One\n\n* Two\n1. Three\n2) Four\n• Five\nSix\nSeven'),
    ).toEqual(['One', 'Two', 'Three', 'Four', 'Five']);
    expect(parseSuggestions('-\n\n')).toEqual([]);
  });

  it('cuts a long line', () => {
    expect(parseSuggestions(`- ${'x'.repeat(500)}`)[0]).toHaveLength(
      SUGGESTION_MAX_LENGTH,
    );
  });
});

describe('suggestionsPrompt', () => {
  it('names the role and the limit, and says to use only the numbers', () => {
    const prompt = suggestionsPrompt('TL');
    expect(prompt).toContain('Team Lead');
    expect(prompt).toContain(`up to ${MAX_SUGGESTIONS}`);
    expect(prompt).toMatch(/Never invent a name/);
  });
});

describe('SuggestionsService', () => {
  it('is off for the agency: worded by rules from the same counts, no model call, nothing kept', async () => {
    const { service, available, focus, write } = build();
    available.mockResolvedValue(false);
    const first = await service.get(user, noon);
    expect(first).toEqual({
      day: '2026-11-01',
      generatedAt: noon.toISOString(),
      items: [
        'Follow up on 3 candidates who have not moved for 7 days (CAND-0001).',
        'Prepare for 2 interviews still to come today.',
        'Find candidates for 1 open job with nobody in the pipeline (REQ-0002).',
      ],
      source: 'RULES',
    });
    await service.get(user, noon);
    expect(write).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it('is off for the agency on a quiet day: an empty list', async () => {
    const { service, available } = build(quiet);
    available.mockResolvedValue(false);
    await expect(service.get(user, noon)).resolves.toMatchObject({
      items: [],
      source: 'RULES',
    });
  });

  it('sends the model the numbers as JSON and nothing about the person', async () => {
    const { service, write } = build();
    await expect(service.get(user, noon)).resolves.toEqual({
      day: '2026-11-01',
      generatedAt: noon.toISOString(),
      items: ['Clear the 3 stale submissions.', 'Prepare for 2 interviews.'],
      source: 'AI',
    });
    const request = write.mock.calls[0]?.[0] as {
      prompt: string;
      userId: string;
    };
    expect(JSON.parse(request.prompt)).toEqual(busy);
    expect(request.prompt).not.toContain('u1');
  });

  it('keeps the day: a repeat costs nothing, a new India day asks again', async () => {
    const { service, write, focus } = build();
    const first = await service.get(user, noon);
    await expect(
      service.get(user, new Date('2026-11-01T17:00:00Z')),
    ).resolves.toBe(first);
    expect(write).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(1);
    // 18:30 UTC is 00:00 India the next day.
    await service.get(user, new Date('2026-11-01T18:31:00Z'));
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('keeps one entry per person', async () => {
    const { service, write } = build();
    await service.get(user, noon);
    await service.get({ ...user, id: 'u2' }, noon);
    await service.get(user, noon);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('answers a quiet day with an empty list and no model call, and does not keep it', async () => {
    const { service, write, focus } = build(quiet);
    await expect(service.get(user, noon)).resolves.toMatchObject({ items: [] });
    await service.get(user, noon);
    expect(write).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it('never keeps a failure', async () => {
    const { service, write } = build();
    write.mockRejectedValueOnce(new Error('provider'));
    await expect(service.get(user, noon)).rejects.toThrow('provider');
    await expect(service.get(user, noon)).resolves.toMatchObject({
      items: expect.any(Array) as string[],
    });
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('answers 502 when the reply holds no suggestion line', async () => {
    const { service } = build(busy, '-\n-');
    await expect(service.get(user, noon)).rejects.toThrow(
      /wrote no suggestions/,
    );
  });

  it('passes the browser-gone signal and the throttle owner to the writer', async () => {
    const { service, write } = build();
    const gone = new AbortController();
    await service.get(user, noon, gone.signal);
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', signal: gone.signal }),
    );
  });

  it('holds a bounded number of people', async () => {
    const { service } = build();
    for (let i = 0; i < MAX_CACHED_USERS + 5; i++) {
      await service.get({ ...user, id: `user-${i}` }, noon);
    }
    const cache = (service as unknown as { cache: Map<string, unknown> }).cache;
    expect(cache.size).toBe(MAX_CACHED_USERS);
    expect(cache.has('user-0')).toBe(false);
  });

  it("drops yesterday's entries when today's are written", async () => {
    const { service } = build();
    await service.get({ ...user, id: 'a' }, noon);
    await service.get({ ...user, id: 'b' }, new Date('2026-11-02T06:30:00Z'));
    const cache = (service as unknown as { cache: Map<string, unknown> }).cache;
    expect([...cache.keys()]).toEqual(['b']);
  });
});
