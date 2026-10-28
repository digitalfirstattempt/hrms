import { MAX_ASSISTANT_MESSAGE, MAX_ASSISTANT_MESSAGES } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AskAssistantDto } from './ask-assistant.dto.js';

/** The sentences the global pipe would answer with, for a body. */
async function problems(body: unknown): Promise<string[]> {
  const errors = await validate(plainToInstance(AskAssistantDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const out: string[] = [];
  const walk = (list: typeof errors) => {
    for (const e of list) {
      out.push(...Object.values(e.constraints ?? {}));
      walk(e.children ?? []);
    }
  };
  walk(errors);
  return out;
}

const turn = (role: string, text: string) => ({ role, text });

describe('AskAssistantDto', () => {
  it('accepts a question', async () => {
    expect(await problems({ messages: [turn('user', 'hi')] })).toEqual([]);
  });

  it('accepts the longest text and the most messages', async () => {
    const messages = Array.from({ length: MAX_ASSISTANT_MESSAGES }, (_, i) =>
      turn(
        i % 2 === 0 ? 'user' : 'assistant',
        'x'.repeat(MAX_ASSISTANT_MESSAGE),
      ),
    );
    expect(await problems({ messages })).toEqual([]);
  });

  it('trims each text, so spaces alone are not a question', async () => {
    expect(await problems({ messages: [turn('user', '   ')] })).toEqual([
      'Write a message.',
    ]);
    const dto = plainToInstance(AskAssistantDto, {
      messages: [turn('user', '  hi  ')],
    });
    expect(dto.messages[0]?.text).toBe('hi');
  });

  it('refuses no messages, or too many', async () => {
    expect(await problems({ messages: [] })).toEqual(['Ask a question.']);
    const messages = Array.from({ length: MAX_ASSISTANT_MESSAGES + 1 }, () =>
      turn('user', 'hi'),
    );
    expect(await problems({ messages })).toEqual([
      `A conversation can hold at most ${MAX_ASSISTANT_MESSAGES} messages. Start a new one.`,
    ]);
  });

  it('refuses a text over the limit with a sentence', async () => {
    expect(
      await problems({
        messages: [turn('user', 'x'.repeat(MAX_ASSISTANT_MESSAGE + 1))],
      }),
    ).toEqual([
      `A message can be at most ${MAX_ASSISTANT_MESSAGE} characters.`,
    ]);
  });

  it.each(['system', 'tool', 'USER', '', 7])(
    'refuses the speaker %j: only the user and the assistant speak',
    async (role) => {
      expect(
        await problems({ messages: [turn(String(role), 'hi')] }),
      ).toContain('Choose user or assistant.');
    },
  );

  it('refuses a body that is not a list of messages, or a message with a field it does not know', async () => {
    expect(await problems({ messages: 'hi' })).not.toEqual([]);
    expect(await problems({})).not.toEqual([]);
    expect(
      await problems({
        messages: [{ role: 'user', text: 'hi', owner: 'someone' }],
      }),
    ).toEqual(['property owner should not exist']);
    expect(
      await problems({ messages: [turn('user', 'hi')], userId: 'x' }),
    ).toEqual(['property userId should not exist']);
  });
});
