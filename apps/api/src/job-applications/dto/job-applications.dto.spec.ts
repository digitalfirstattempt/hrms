import { EMAIL_MESSAGE, PHONE_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApplyDto } from './job-applications.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(ApplyDto, body);
  const errors = await validate(dto, { whitelist: true });
  const problems = Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
  return { dto, problems };
}

describe('ApplyDto phone and email (T-2441a)', () => {
  it('stores the phone as 10 digits and the email lower-case', async () => {
    const { dto, problems } = await check({
      name: 'Deepa',
      phone: '0 98765 43210',
      email: ' Deepa@Example.test ',
    });
    expect(problems).toEqual({});
    expect(dto.phone).toBe('9876543210');
    expect(dto.email).toBe('deepa@example.test');
  });

  it('refuses a bad phone and a bad email with the shared sentences', async () => {
    const { problems } = await check({
      name: 'Deepa',
      phone: '5876543210',
      email: 'dëepa@example.test',
    });
    expect(problems).toEqual({
      phone: [PHONE_MESSAGE],
      email: [EMAIL_MESSAGE],
    });
  });

  it('needs the phone and clears an empty or null email', async () => {
    expect((await check({ name: 'Deepa' })).problems).toEqual({
      phone: [PHONE_MESSAGE],
    });
    for (const email of ['', '  ', null]) {
      const { dto, problems } = await check({
        name: 'Deepa',
        phone: '9876543210',
        email,
      });
      expect(problems).toEqual({});
      expect(dto.email).toBeNull();
    }
  });
});
