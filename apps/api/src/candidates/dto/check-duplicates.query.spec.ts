import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CheckDuplicatesQuery } from './check-duplicates.query.js';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(CheckDuplicatesQuery, query);
  const errors = await validate(dto);
  return { dto, errors };
}

const NOTHING = 'Enter a phone number or an email to check.';

describe('CheckDuplicatesQuery', () => {
  it('normalises a phone number to its 10 digits', async () => {
    const { dto, errors } = await check({ phone: '+91 98765 43210' });
    expect(errors).toEqual([]);
    expect(dto.phone).toBe('9876543210');
  });

  it('accepts an email alone and lower-cases and trims it', async () => {
    const { dto, errors } = await check({ email: '  Deepa@Example.TEST ' });
    expect(errors).toEqual([]);
    expect(dto.email).toBe('deepa@example.test');
    expect(dto.phone).toBeUndefined();
  });

  it('accepts a phone and an email together', async () => {
    const { errors } = await check({
      phone: '098765-43210',
      email: 'deepa@example.test',
    });
    expect(errors).toEqual([]);
  });

  it('asks for something to check when neither phone nor email is sent', async () => {
    const { errors } = await check({});
    expect(errors.map((e) => e.property)).toEqual(['phone']);
    expect(errors[0].constraints).toHaveProperty('isDefined', NOTHING);
  });

  it('asks for something to check when the phone is null', async () => {
    const { errors } = await check({ phone: null });
    expect(errors[0].constraints).toHaveProperty('isDefined', NOTHING);
  });

  it('rejects a phone that is not an Indian mobile number, and passes the trimmed text on', async () => {
    const short = await check({ phone: ' 12345 ' });
    expect(short.dto.phone).toBe('12345');
    expect(short.errors[0].constraints).toHaveProperty(
      'matches',
      'Enter a 10-digit mobile number, with or without +91.',
    );

    const blank = await check({ phone: '' });
    expect(blank.errors[0].constraints).toHaveProperty('matches');
  });

  it('rejects a phone that is not text', async () => {
    const { errors } = await check({ phone: 9876543210 });
    expect(errors[0].constraints).toHaveProperty('isString');
  });

  it('rejects an email that is not valid, and one over 254 characters', async () => {
    const invalid = await check({ email: 'not-an-email' });
    expect(invalid.errors[0].constraints).toHaveProperty(
      'isEmail',
      'Enter a valid email address.',
    );

    const long = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(62)}.com`;
    const tooLong = await check({ email: long });
    expect(tooLong.errors[0].constraints).toHaveProperty('maxLength');
  });

  it('rejects an email that is not text, leaving it unchanged', async () => {
    const { dto, errors } = await check({ email: 42 });
    expect(dto.email).toBe(42);
    expect(errors[0].constraints).toHaveProperty('isEmail');
  });
});
