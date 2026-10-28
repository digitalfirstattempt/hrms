import type Anthropic from '@anthropic-ai/sdk';
import { BadGatewayException } from '@nestjs/common';
import type { AssistantModel } from './assistant-model.js';
import { AssistantService, systemPrompt } from './assistant.service.js';
import { ASSISTANT_TOOLS, AssistantTools } from './assistant-tools.js';

const user = {
  id: 'u1',
  name: 'Deepa',
  role: 'MANAGER' as const,
  reportsToId: null,
};

const message = (
  content: unknown[],
  stop_reason: Anthropic.StopReason,
): Anthropic.Message => ({ content, stop_reason }) as Anthropic.Message;

describe('systemPrompt', () => {
  it('names the person, their role and the India day, and says the assistant only reads', () => {
    // 23:00 UTC on 31 Oct is 04:30 on 1 Nov in India.
    const prompt = systemPrompt(user, new Date('2026-10-31T23:00:00Z'));
    expect(prompt).toContain('Deepa, Manager');
    expect(prompt).toContain('Today is 2026-11-01');
    expect(prompt).toContain('"This month" is 2026-11-01 to 2026-11-01');
    expect(prompt).toContain('You can only read.');
  });
});

describe('AssistantService', () => {
  const dto = { messages: [{ role: 'user' as const, text: 'hi' }] };

  function build(create: AssistantModel['create']) {
    const run = vi.fn<AssistantTools['run']>();
    const service = new AssistantService({ enabled: true, create }, {
      run,
    } as unknown as AssistantTools);
    return { service, run };
  }

  it('runs a lookup as the caller and gives the model what it returned', async () => {
    const create = vi
      .fn<AssistantModel['create']>()
      .mockResolvedValueOnce(
        message(
          [
            {
              type: 'tool_use',
              id: 't1',
              name: 'pipeline_summary',
              input: { from: '2026-10-01' },
            },
          ],
          'tool_use',
        ),
      )
      .mockResolvedValueOnce(
        message([{ type: 'text', text: ' Two. ' }], 'end_turn'),
      );
    const { service, run } = build(create);
    run.mockResolvedValue('{"joinings":2}');
    const reply = await service.ask(user, dto);
    expect(reply).toEqual({ answer: 'Two.', lookups: ['pipeline_summary'] });
    expect(run).toHaveBeenCalledWith(user, 'pipeline_summary', {
      from: '2026-10-01',
    });
    const second = create.mock.calls[1]?.[0];
    expect(second?.tools).toBe(ASSISTANT_TOOLS);
    expect(second?.messages.at(-1)).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 't1', content: '{"joinings":2}' },
      ],
    });
  });

  it('hands an unexpected lookup failure to the model without its detail', async () => {
    const create = vi
      .fn<AssistantModel['create']>()
      .mockResolvedValueOnce(
        message(
          [{ type: 'tool_use', id: 't1', name: 'run_report', input: {} }],
          'tool_use',
        ),
      )
      .mockResolvedValueOnce(
        message([{ type: 'text', text: 'Sorry.' }], 'end_turn'),
      );
    const { service, run } = build(create);
    run.mockRejectedValue(new Error('select * from secrets'));
    await service.ask(user, dto);
    const result = create.mock.calls[1]?.[0].messages.at(-1)?.content;
    expect(result).toEqual([
      {
        type: 'tool_result',
        tool_use_id: 't1',
        content: 'That lookup failed. Answer without it.',
        is_error: true,
      },
    ]);
  });

  it("answers 502, never the provider's words, when the model call fails", async () => {
    const { service } = build(() => Promise.reject(new Error('sk-ant-leak')));
    await expect(service.ask(user, dto)).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    await expect(service.ask(user, dto)).rejects.not.toThrow(/sk-ant/);
  });
});
