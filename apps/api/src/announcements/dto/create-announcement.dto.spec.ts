import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_POLL_OPTIONS, MIN_POLL_OPTIONS } from '@fa/shared';
import { CreateAnnouncementDto } from './create-announcement.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(CreateAnnouncementDto, body);
  const errors = await validate(dto);
  return { dto, errors };
}

const base = {
  title: 'Office closed on Friday',
  body: 'Deepa, see you Monday.',
};

function messagesOf(errors: { constraints?: Record<string, string> }[]) {
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('CreateAnnouncementDto', () => {
  it('accepts a plain announcement and trims the title and body', async () => {
    const { dto, errors } = await check({
      title: '  Office closed on Friday  ',
      body: '\n Deepa, see you Monday. ',
    });
    expect(errors).toEqual([]);
    expect(dto.title).toBe('Office closed on Friday');
    expect(dto.body).toBe('Deepa, see you Monday.');
  });

  it('leaves the poll out when pollOptions is missing or null', async () => {
    expect((await check({ ...base })).errors).toEqual([]);
    expect((await check({ ...base, pollOptions: null })).errors).toEqual([]);
  });

  it('accepts a poll with trimmed, distinct options', async () => {
    const { dto, errors } = await check({
      ...base,
      pollOptions: ['  Friday lunch ', 'Saturday dinner'],
    });
    expect(errors).toEqual([]);
    expect(dto.pollOptions).toEqual(['Friday lunch', 'Saturday dinner']);
  });

  it('rejects a missing or blank title with the plain sentence', async () => {
    const blank = await check({ ...base, title: '   ' });
    expect(messagesOf(blank.errors)).toContain('Enter a title.');

    const missing = await check({ body: 'Hello' });
    expect(missing.errors.map((e) => e.property)).toContain('title');
  });

  it('rejects a title over 120 characters and a non-text title', async () => {
    const long = await check({ ...base, title: 'a'.repeat(121) });
    expect(long.errors[0].constraints).toHaveProperty('maxLength');
    expect(messagesOf(long.errors)).toContain(
      'Keep the title to 120 characters or fewer.',
    );

    const number = await check({ ...base, title: 42 });
    expect(number.errors[0].constraints).toHaveProperty('isString');
  });

  it('rejects a blank, missing, long or non-text body', async () => {
    expect(messagesOf((await check({ ...base, body: ' ' })).errors)).toContain(
      'Write the message.',
    );
    expect(
      (await check({ title: base.title })).errors.map((e) => e.property),
    ).toContain('body');
    expect(
      messagesOf((await check({ ...base, body: 'b'.repeat(4001) })).errors),
    ).toContain('Keep the message to 4000 characters or fewer.');
    expect(
      (await check({ ...base, body: true })).errors[0].constraints,
    ).toHaveProperty('isString');
  });

  it('accepts a body of exactly 4000 characters', async () => {
    const { errors } = await check({ ...base, body: 'b'.repeat(4000) });
    expect(errors).toEqual([]);
  });

  it('rejects a poll that is not a list, with the list sentence', async () => {
    const { dto, errors } = await check({ ...base, pollOptions: 'Friday' });
    expect(dto.pollOptions).toBe('Friday');
    expect(messagesOf(errors)).toContain('List the poll options.');
  });

  it('passes non-text list items through the trim for the validators to reject', async () => {
    const { dto, errors } = await check({
      ...base,
      pollOptions: [1, ' Friday '],
    });
    expect(dto.pollOptions).toEqual([1, 'Friday']);
    expect(messagesOf(errors)).toContain('Each poll option must be text.');
  });

  it('rejects a poll with fewer than the minimum or more than the maximum options', async () => {
    const few = await check({ ...base, pollOptions: ['Only one'] });
    expect(MIN_POLL_OPTIONS).toBe(2);
    expect(messagesOf(few.errors)).toContain(
      `Give the poll at least ${MIN_POLL_OPTIONS} options.`,
    );

    const options = Array.from(
      { length: MAX_POLL_OPTIONS + 1 },
      (_, i) => `o${i}`,
    );
    const many = await check({ ...base, pollOptions: options });
    expect(messagesOf(many.errors)).toContain(
      `Give the poll at most ${MAX_POLL_OPTIONS} options.`,
    );
  });

  it('rejects a blank poll option after trimming', async () => {
    const { errors } = await check({ ...base, pollOptions: ['Friday', '   '] });
    expect(messagesOf(errors)).toContain('Fill in every poll option.');
  });

  it('rejects a poll option over 100 characters', async () => {
    const { errors } = await check({
      ...base,
      pollOptions: ['Friday', 'x'.repeat(101)],
    });
    expect(messagesOf(errors)).toContain(
      'Keep each poll option to 100 characters or fewer.',
    );
  });

  it('rejects duplicate poll options, ignoring case and surrounding spaces', async () => {
    const { errors } = await check({
      ...base,
      pollOptions: ['Friday lunch', '  FRIDAY LUNCH '],
    });
    expect(messagesOf(errors)).toContain('Each poll option must be different.');
  });

  it('keeps the identity of non-text options when checking for duplicates', async () => {
    const { errors } = await check({ ...base, pollOptions: [1, 1] });
    expect(messagesOf(errors)).toContain('Each poll option must be different.');
    expect(messagesOf(errors)).toContain('Each poll option must be text.');
  });
});
