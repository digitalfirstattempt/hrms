import { EMAIL_MESSAGE, PHONE_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateLeadDto } from './create-lead.dto.js';
import { UpdateLeadDto } from './update-lead.dto.js';

async function check<T extends object>(
  cls: new () => T,
  body: Record<string, unknown>,
) {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, { whitelist: true });
  const problems = Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
  return { dto, problems };
}

const valid = { name: 'Deepa', phone: '9876543210', source: 'NAUKRI' };

describe('CreateLeadDto phone and email (T-2441a)', () => {
  it('stores the phone as 10 digits and the email lower-case', async () => {
    const { dto, problems } = await check(CreateLeadDto, {
      ...valid,
      phone: '+91-98765-43210',
      email: ' Deepa@Example.test',
    });
    expect(problems).toEqual({});
    expect(dto.phone).toBe('9876543210');
    expect(dto.email).toBe('deepa@example.test');
  });

  it('refuses a bad email and a bad phone with the shared sentences', async () => {
    const { problems } = await check(CreateLeadDto, {
      ...valid,
      phone: '022 2345 6789',
      email: 'dëepa@example.test',
    });
    expect(problems).toEqual({
      phone: [PHONE_MESSAGE],
      email: [EMAIL_MESSAGE],
    });
  });

  it('clears an empty or null email', async () => {
    for (const email of ['', null]) {
      const { dto, problems } = await check(CreateLeadDto, { ...valid, email });
      expect(problems).toEqual({});
      expect(dto.email).toBeNull();
    }
  });
});

describe('UpdateLeadDto (T-2441a)', () => {
  it('passes without phone or email, so stored values are not re-checked', async () => {
    expect((await check(UpdateLeadDto, { notes: 'Called' })).problems).toEqual(
      {},
    );
  });

  it('checks the email when it is sent', async () => {
    expect(
      (await check(UpdateLeadDto, { email: 'deepa@example' })).problems,
    ).toEqual({ email: [EMAIL_MESSAGE] });
  });
});
