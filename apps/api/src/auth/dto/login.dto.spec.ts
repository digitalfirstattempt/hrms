import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LoginDto } from './login.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(LoginDto, body);
  const errors = await validate(dto);
  return { dto, errors };
}

describe('LoginDto', () => {
  it('accepts a valid body and normalises the email', async () => {
    const { dto, errors } = await check({
      email: '  Deepa@Example.COM ',
      password: 's3cret',
    });
    expect(errors).toEqual([]);
    expect(dto.email).toBe('deepa@example.com');
    expect(dto.password).toBe('s3cret');
  });

  it('leaves a non-string email untouched and rejects it', async () => {
    const { dto, errors } = await check({ email: 42, password: 's3cret' });
    expect(dto.email).toBe(42);
    expect(errors.map((e) => e.property)).toEqual(['email']);
    expect(Object.values(errors[0].constraints ?? {})).toContain(
      'Enter a valid email address.',
    );
  });

  it('rejects an invalid email with a plain message', async () => {
    const { errors } = await check({ email: 'not-an-email', password: 'x' });
    expect(errors[0].constraints?.isEmail).toBe('Enter a valid email address.');
  });

  it('rejects an email over 254 characters', async () => {
    const email = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(62)}.com`;
    const { errors } = await check({ email, password: 'x' });
    expect(email.length).toBeGreaterThan(254);
    expect(errors[0].constraints).toHaveProperty('maxLength');
  });

  it('rejects an empty password with a plain message', async () => {
    const { errors } = await check({
      email: 'deepa@example.com',
      password: '',
    });
    expect(errors.map((e) => e.property)).toEqual(['password']);
    expect(errors[0].constraints?.isNotEmpty).toBe('Enter your password.');
  });

  it('rejects a non-string or over-long password', async () => {
    const nonString = await check({ email: 'deepa@example.com', password: 7 });
    expect(nonString.errors[0].constraints).toHaveProperty('isString');

    const long = await check({
      email: 'deepa@example.com',
      password: 'p'.repeat(257),
    });
    expect(long.errors[0].constraints).toHaveProperty('maxLength');
  });
});
