import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CLIENT_CUSTOM_FIELD_ANSWER_MAX } from '@fa/shared';
import { UpdateClientAnswersDto } from './update-client-answers.dto.js';

const ID = '1d2c3b4a-5f6e-4d7c-9b8a-6f5e4d3c2b1a';

async function messages(body: Record<string, unknown>) {
  const errors = await validate(plainToInstance(UpdateClientAnswersDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('UpdateClientAnswersDto (T-2465)', () => {
  it('accepts answers by field id, an empty map and an answer at the limit', async () => {
    expect(await messages({ clientFieldAnswers: { [ID]: 'B.Com' } })).toEqual(
      [],
    );
    expect(await messages({ clientFieldAnswers: {} })).toEqual([]);
    expect(
      await messages({
        clientFieldAnswers: {
          [ID]: 'x'.repeat(CLIENT_CUSTOM_FIELD_ANSWER_MAX),
        },
      }),
    ).toEqual([]);
  });

  it.each([
    ['missing', {}],
    ['null', { clientFieldAnswers: null }],
    ['a list', { clientFieldAnswers: ['B.Com'] }],
    ['a key that is no id', { clientFieldAnswers: { qualification: 'B.Com' } }],
    ['a number answer', { clientFieldAnswers: { [ID]: 5 } }],
    [
      'an answer over the limit',
      {
        clientFieldAnswers: {
          [ID]: 'x'.repeat(CLIENT_CUSTOM_FIELD_ANSWER_MAX + 1),
        },
      },
    ],
  ])('refuses %s with one sentence', async (_, body) => {
    const got = await messages(body);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatch(/^Send the client's field answers/);
  });
});
