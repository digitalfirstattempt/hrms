import { BadGatewayException, Injectable } from '@nestjs/common';
import { MAX_SUGGESTIONS, ROLE_LABEL } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { indiaDay } from '../common/date-only.js';
import { AssistantFacts, isQuiet } from './assistant-facts.js';
import type { SuggestionsResponse } from './dto/assistant.response.js';
import { PlainWriter } from './plain-writer.js';
import { ruleSuggestions } from './rule-based-writer.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** How long one set of suggestions may take in all, whatever the provider does. */
export const SUGGESTIONS_DEADLINE_MS = 60_000;
/** Longest one suggestion, in characters. */
export const SUGGESTION_MAX_LENGTH = 200;
/** Most people whose suggestions are kept, so a flood of sessions cannot grow memory without limit. */
export const MAX_CACHED_USERS = 10_000;

const REFUSED =
  'The AI service declined to write suggestions. Try again later.';
const NO_SUGGESTIONS = 'The AI service wrote no suggestions. Try again.';

/** Standing instructions. The numbers follow as JSON; nothing about the person goes in but their role. */
export function suggestionsPrompt(role: Caller['role']): string {
  return [
    `You help a ${ROLE_LABEL[role]} at a recruitment agency in India decide what to focus on today. You are given counts and codes from their own data, as JSON.`,
    `Write up to ${MAX_SUGGESTIONS} short suggestions, most urgent first. Each is one sentence of at most 25 words that says what to do and why, using the numbers you are given. Mention a code (REQ-0001, CAND-0001) only when it helps.`,
    'Write only from the numbers. Never invent a name, a client, a cause or a number. Skip a number that is 0. Do not suggest anything the numbers do not support.',
    'Format: plain text, one suggestion per line, each starting with "- ". No markdown, no heading, no preface, no closing remark.',
  ].join('\n');
}

/** The suggestions in the model's text: one per line, bullets and numbers stripped, at most five. */
export function parseSuggestions(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((line) => line !== '')
    .slice(0, MAX_SUGGESTIONS)
    .map((line) => line.slice(0, SUGGESTION_MAX_LENGTH));
}

type Cached = { day: string; response: SuggestionsResponse };

/**
 * The "what to focus on today" card (T-810, D-152). The numbers come from `AssistantFacts` as the
 * signed-in person; the model only words them. Written once per person per India day and kept in
 * memory (one API instance and it resets on a restart, like the throttle, D-020): a repeat
 * request costs nothing and takes no throttle slot. A day with nothing to act on is answered
 * without the model. A failure is never kept, so the next request tries again.
 */
@Injectable()
export class SuggestionsService {
  /** Insertion order is write order, so yesterday's entries sit at the front. */
  private readonly cache = new Map<string, Cached>();

  constructor(
    private readonly facts: AssistantFacts,
    private readonly writer: PlainWriter,
  ) {}

  async get(
    user: Caller,
    now = new Date(),
    signal?: AbortSignal,
  ): Promise<SuggestionsResponse> {
    const day = indiaDay(now);
    // AI off for the agency, or no key: the same counts worded by fixed rules, nothing kept or sent (T-1910, D-1910).
    if (!(await this.writer.available(user.agencyId))) {
      const facts = await this.facts.focus(user, now);
      return {
        day,
        generatedAt: now.toISOString(),
        items: ruleSuggestions(facts),
        source: 'RULES',
      };
    }
    const kept = this.cache.get(user.id);
    if (kept?.day === day) return kept.response;

    const facts = await this.facts.focus(user, now);
    if (isQuiet(facts)) {
      return { day, generatedAt: now.toISOString(), items: [], source: 'AI' };
    }
    const text = await this.writer.write({
      userId: user.id,
      agencyId: user.agencyId,
      system: suggestionsPrompt(user.role),
      prompt: JSON.stringify(facts),
      deadlineMs: SUGGESTIONS_DEADLINE_MS,
      signal,
      refused: REFUSED,
      empty: NO_SUGGESTIONS,
    });
    const items = parseSuggestions(text);
    if (items.length === 0) throw new BadGatewayException(NO_SUGGESTIONS);
    const response: SuggestionsResponse = {
      day,
      generatedAt: now.toISOString(),
      items,
      source: 'AI',
    };
    this.keep(user.id, { day, response });
    return response;
  }

  private keep(userId: string, entry: Cached): void {
    this.cache.delete(userId);
    for (const [key, value] of this.cache) {
      if (value.day === entry.day) break;
      this.cache.delete(key);
    }
    if (this.cache.size >= MAX_CACHED_USERS) {
      const oldest = this.cache.keys().next();
      if (!oldest.done) this.cache.delete(oldest.value);
    }
    this.cache.set(userId, entry);
  }
}
