import Anthropic from '@anthropic-ai/sdk';
import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { LimitsService } from '../limits/limits.service.js';
import { aiStatus, NOT_SET_UP } from './ai-status.js';
import { ASSISTANT_MODEL, type AssistantModel } from './assistant-model.js';
import { AssistantThrottle } from './assistant-throttle.js';
import { callModel } from './model-call.js';

const TOOK_TOO_LONG = 'The AI service took too long. Try again in a moment.';

/** One plain-text completion: no lookups, no tools. */
export type PlainRequest = {
  /** Whose throttle slot the completion takes. */
  userId: string;
  /** The agency whose `assistant.questionsPer10Min` setting applies (T-1500, D-780). */
  agencyId: string;
  system: string;
  /** The one user message. */
  prompt: string;
  /** How long the completion may take in all, whatever the provider does. */
  deadlineMs: number;
  /** Ends it early (the browser went away). */
  signal?: AbortSignal;
  /** What to say when the model declines, and when it writes nothing: the 502 sentences. */
  refused: string;
  empty: string;
};

/**
 * What the writers share (T-801 job descriptions, T-810 suggestions and team reports): the key
 * switch (503, nothing sent), a slot from `AssistantThrottle` (a completion counts as one
 * question, 429 over the limit), a deadline joined with the browser-gone signal (504), and one
 * sentence for a provider failure, a refusal or an empty reply (502). Same setup as the
 * assistant (D-094). The model gets only the prompt the caller built.
 */
@Injectable()
export class PlainWriter {
  private readonly logger = new Logger(PlainWriter.name);

  constructor(
    @Inject(ASSISTANT_MODEL) private readonly model: AssistantModel,
    private readonly throttle: AssistantThrottle,
    private readonly settings: AppSettingsService,
    private readonly limits: LimitsService,
  ) {}

  /** Whether the AI writes for this agency and, when not, whether its own switch is why (T-2508). */
  status(agencyId: string): Promise<{ enabled: boolean; aiOff: boolean }> {
    return aiStatus(this.model, this.settings, agencyId);
  }

  /**
   * Whether this agency's AI writers run (T-1910, D-1910): a key is set on the server AND the agency's Owner turned
   * `assistant.aiEnabled` on (off by default). When false the callers write from fixed rules and the model is never called.
   */
  async available(agencyId: string): Promise<boolean> {
    return (await this.status(agencyId)).enabled;
  }

  /** Throws the 503, 429, 504 or 502; returns the model's text, trimmed and never empty. */
  async write(request: PlainRequest): Promise<string> {
    if (!(await this.available(request.agencyId))) {
      throw new ServiceUnavailableException(NOT_SET_UP);
    }
    const free = this.throttle.reserve(
      request.userId,
      await this.settings.get('assistant.questionsPer10Min', request.agencyId),
    );
    try {
      // A completion is one AI request of the agency's monthly quota (T-824, D-733).
      await this.limits.consumeForUser(request.userId, 'AI_CALLS');
      return await this.complete(
        request,
        AbortSignal.any([
          AbortSignal.timeout(request.deadlineMs),
          ...(request.signal ? [request.signal] : []),
        ]),
      );
    } finally {
      free();
    }
  }

  private async complete(
    { system, prompt, refused, empty }: PlainRequest,
    signal: AbortSignal,
  ): Promise<string> {
    const reply = await callModel(
      () =>
        this.model.create({
          system,
          messages: [{ role: 'user', content: prompt }],
          signal,
        }),
      signal,
      this.logger,
      TOOK_TOO_LONG,
    );
    if (reply.stop_reason === 'refusal') throw new BadGatewayException(refused);
    const text = reply.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    if (text === '') throw new BadGatewayException(empty);
    return text;
  }
}
