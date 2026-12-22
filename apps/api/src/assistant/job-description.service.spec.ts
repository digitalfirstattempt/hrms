import Anthropic from '@anthropic-ai/sdk';
import {
  BadGatewayException,
  GatewayTimeoutException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MAX_JOB_DESCRIPTION } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { AssistantModel } from './assistant-model.js';
import type { LimitsService } from '../limits/limits.service.js';
import { AssistantThrottle } from './assistant-throttle.js';
import { PlainWriter } from './plain-writer.js';
import { NOT_SET_UP } from './ai-status.js';
import type { DraftJobDescriptionDto } from './dto/draft-job-description.dto.js';
import {
  DRAFT_DEADLINE_MS,
  JOB_DESCRIPTION_PROMPT,
  JobDescriptionService,
  jobDescriptionRequest,
} from './job-description.service.js';

const user = { id: 'u1', agencyId: '00000000-0000-4000-8000-000000000001' };
const details = (extra: Partial<DraftJobDescriptionDto> = {}) =>
  ({ title: 'Support executive', ...extra }) as DraftJobDescriptionDto;

const message = (
  content: unknown[],
  stop_reason: Anthropic.StopReason = 'end_turn',
) => ({ content, stop_reason }) as Anthropic.Message;
const text = (t: string) => message([{ type: 'text', text: t }]);

function build(
  create = vi.fn().mockResolvedValue(text('About the role:\n- Answer calls.')),
  enabled = true,
  aiOn = true,
) {
  const model = { enabled, create } as unknown as AssistantModel;
  const reserve = vi.fn(() => vi.fn());
  const throttle = { reserve } as unknown as AssistantThrottle;
  const settings = {
    get: vi.fn((key: string) =>
      Promise.resolve(key === 'assistant.aiEnabled' ? aiOn : 20),
    ),
  } as unknown as AppSettingsService;
  return {
    create,
    reserve,
    service: new JobDescriptionService(
      new PlainWriter(model, throttle, settings, {
        consumeForUser: vi.fn(),
      } as unknown as LimitsService),
    ),
  };
}

describe('jobDescriptionRequest', () => {
  it('sends the title alone when nothing else was typed', () => {
    expect(jobDescriptionRequest(details())).toBe(
      'Job title: Support executive',
    );
  });

  it('labels each detail the person typed and leaves out the empty ones', () => {
    expect(
      jobDescriptionRequest(
        details({
          skills: 'Hindi, Excel',
          experience: '2 to 4 years',
          notes: null,
        }),
      ),
    ).toBe(
      'Job title: Support executive\nSkills: Hindi, Excel\nExperience: 2 to 4 years',
    );
    expect(jobDescriptionRequest(details({ notes: 'Night shift' }))).toContain(
      'Notes from the client: Night shift',
    );
  });
});

describe('JobDescriptionService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reports whether the AI writes for the agency: a key and the agency setting', async () => {
    await expect(build().service.status(user)).resolves.toEqual({
      enabled: true,
      aiOff: false,
    });
    // On for the agency, no key on the server.
    await expect(build(undefined, false).service.status(user)).resolves.toEqual(
      { enabled: false, aiOff: false },
    );
    await expect(
      build(undefined, true, false).service.status(user),
    ).resolves.toEqual({ enabled: false, aiOff: true });
  });

  it.each([
    ['no key', false, true],
    ['the agency setting off (the default)', true, false],
  ])(
    'writes from the template with %s: no provider call, no throttle slot',
    async (_label, enabled, aiOn) => {
      const { service, create, reserve } = build(undefined, enabled, aiOn);
      const res = await service.draft(
        user,
        details({ skills: 'Hindi, Excel', experience: '2 to 4 years' }),
      );
      expect(res.source).toBe('RULES');
      expect(res.description).toContain('We are hiring a Support executive.');
      expect(res.description).toContain('- Experience: 2 to 4 years');
      expect(res.description).toContain('Skills:\n- Hindi\n- Excel');
      expect(create).not.toHaveBeenCalled();
      expect(reserve).not.toHaveBeenCalled();
    },
  );

  it('sends the model the standing prompt and only the typed details, with no tools', async () => {
    const { service, create } = build();
    await expect(
      service.draft(user, details({ skills: 'Excel' })),
    ).resolves.toEqual({
      description: 'About the role:\n- Answer calls.',
      source: 'AI',
    });
    expect(create).toHaveBeenCalledTimes(1);
    const request = create.mock.calls[0]?.[0] as Parameters<
      AssistantModel['create']
    >[0];
    expect(request.system).toBe(JOB_DESCRIPTION_PROMPT);
    expect(request.messages).toEqual([
      { role: 'user', content: 'Job title: Support executive\nSkills: Excel' },
    ]);
    expect(request.tools).toBeUndefined();
    expect(request.toolChoice).toBeUndefined();
    expect(JSON.stringify(request)).not.toContain('u1');
  });

  it('takes a slot of the assistant limit with the Owner setting, and gives it back', async () => {
    const free = vi.fn();
    const { service, reserve } = build();
    reserve.mockReturnValue(free);
    await service.draft(user, details());
    expect(reserve).toHaveBeenCalledWith('u1', 20);
    expect(free).toHaveBeenCalledTimes(1);
  });

  it('gives the slot back when the draft fails', async () => {
    const free = vi.fn();
    const { service, reserve } = build(
      vi.fn().mockRejectedValue(new Error('x')),
    );
    reserve.mockReturnValue(free);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await expect(service.draft(user, details())).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(free).toHaveBeenCalledTimes(1);
  });

  it('joins the text blocks, trims, and skips thinking blocks', async () => {
    const { service } = build(
      vi.fn().mockResolvedValue(
        message([
          { type: 'thinking', thinking: 'hmm', signature: 's' },
          { type: 'text', text: '  Part one.' },
          { type: 'text', text: 'Part two.  ' },
        ]),
      ),
    );
    await expect(service.draft(user, details())).resolves.toEqual({
      description: 'Part one.\nPart two.',
      source: 'AI',
    });
  });

  it('cuts a draft that passes the longest job description', async () => {
    const { service } = build(
      vi.fn().mockResolvedValue(text('x'.repeat(MAX_JOB_DESCRIPTION + 500))),
    );
    const { description } = await service.draft(user, details());
    expect(description).toHaveLength(MAX_JOB_DESCRIPTION);
  });

  it('answers 502 with a sentence for a refusal and for an empty reply', async () => {
    const refused = build(
      vi.fn().mockResolvedValue(message([], 'refusal')),
    ).service;
    await expect(refused.draft(user, details())).rejects.toThrow(
      /declined to write this/,
    );
    const empty = build(vi.fn().mockResolvedValue(text('   '))).service;
    await expect(empty.draft(user, details())).rejects.toThrow(/wrote nothing/);
  });

  it('answers 502, logs only the status, and never repeats the provider text', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const error = Anthropic.APIError.generate(
      529,
      { error: { message: 'secret echo of the request' } },
      'secret echo of the request',
      new Headers(),
    );
    const { service } = build(vi.fn().mockRejectedValue(error));
    const failure = await service
      .draft(user, details())
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(BadGatewayException);
    expect((failure as Error).message).toBe(
      'The AI service did not answer. Try again in a moment.',
    );
    expect(log).toHaveBeenCalledWith('The model request failed (529).');
  });

  it('answers 504 when the browser goes away, and does not call the provider if already gone', async () => {
    const gone = new AbortController();
    const create = vi.fn(
      (r: Parameters<AssistantModel['create']>[0]) =>
        new Promise<Anthropic.Message>((_, reject) =>
          r.signal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          ),
        ),
    );
    const { service } = build(create);
    const pending = service.draft(user, details(), gone.signal);
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    gone.abort();
    await expect(pending).rejects.toBeInstanceOf(GatewayTimeoutException);

    const early = new AbortController();
    early.abort();
    const second = build();
    await expect(
      second.service.draft(user, details(), early.signal),
    ).rejects.toBeInstanceOf(GatewayTimeoutException);
    expect(second.create).not.toHaveBeenCalled();
  });

  it('answers 504 when the draft passes its own deadline', async () => {
    const deadline = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(deadline.signal);
    const create = vi.fn(
      (r: Parameters<AssistantModel['create']>[0]) =>
        new Promise<Anthropic.Message>((_, reject) =>
          r.signal?.addEventListener('abort', () => reject(new Error('t'))),
        ),
    );
    const { service } = build(create);
    const pending = service.draft(user, details());
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    deadline.abort();
    await expect(pending).rejects.toBeInstanceOf(GatewayTimeoutException);
    expect(timeout).toHaveBeenCalledWith(DRAFT_DEADLINE_MS);
  });
});
