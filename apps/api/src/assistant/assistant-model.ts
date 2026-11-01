import Anthropic from '@anthropic-ai/sdk';
import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const ASSISTANT_MODEL = 'ASSISTANT_MODEL';

/** The one model the assistant talks to (D-094). Changing it is a decision, not a setting. */
const MODEL = 'claude-opus-5-5';
/** An answer is a few sentences or a short list; thinking at effort `low` is small too (D-094). */
const MAX_OUTPUT_TOKENS = 4_000;
const REQUEST_TIMEOUT_MS = 60_000;
/** One retry of a request the SDK may repeat (429, 5xx, a dropped connection); the question's own deadline bounds the rest. */
const MAX_RETRIES = 1;

export type AssistantRequest = {
  system: string;
  messages: Anthropic.MessageParam[];
  /** Left out for a plain completion with no lookups (the job description writer, T-801). */
  tools?: Anthropic.Tool[];
  /** `none` still names the tools (the history holds tool calls) but forbids another call: the last round. */
  toolChoice?: 'none';
  /** Ends the request when the question's deadline passes or the browser has gone. */
  signal?: AbortSignal;
};

/**
 * What the assistant needs from a model: whether a key is set, and one request. A fixed value in
 * the e2e specs (`bootApp({ overrides })`), so no test calls the provider.
 */
export type AssistantModel = {
  enabled: boolean;
  create(request: AssistantRequest): Promise<Anthropic.Message>;
};

/**
 * `ANTHROPIC_API_KEY` is read with `getOrThrow` like every deployment value, but an empty value is
 * allowed and means "not set up": the assistant answers 503 with a sentence and nothing is sent
 * to the provider (D-094). The API itself never fails to start because of it.
 */
export const assistantModelProvider: Provider = {
  provide: ASSISTANT_MODEL,
  inject: [ConfigService],
  useFactory: (config: ConfigService): AssistantModel => {
    const apiKey = config.getOrThrow<string>('ANTHROPIC_API_KEY').trim();
    if (apiKey === '') {
      return {
        enabled: false,
        create: () =>
          Promise.reject(new Error('ANTHROPIC_API_KEY is not set.')),
      };
    }
    const client = new Anthropic({
      apiKey,
      timeout: REQUEST_TIMEOUT_MS,
      maxRetries: MAX_RETRIES,
    });
    return {
      enabled: true,
      create: ({ toolChoice, signal, ...request }) =>
        client.messages.create(
          {
            model: MODEL,
            max_tokens: MAX_OUTPUT_TOKENS,
            output_config: { effort: 'low' },
            ...request,
            ...(toolChoice && { tool_choice: { type: toolChoice } }),
          },
          { signal },
        ),
    };
  },
};
