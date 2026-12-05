import { EMAIL_MESSAGE, PHONE_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  RegisterAgencyDto,
  ResendVerificationDto,
} from './agency-registration.dto.js';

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

const valid = {
  agencyName: 'Deepa Staffing',
  ownerName: 'Deepa',
  email: 'deepa@example.test',
  password: 'long-enough-password',
};

describe('RegisterAgencyDto email and phone (T-2441a)', () => {
  it('stores the email lower-case and the phone as 10 digits', async () => {
    const { dto, problems } = await check(RegisterAgencyDto, {
      ...valid,
      email: ' Deepa@Example.TEST',
      phone: '+91 98765 43210',
    });
    expect(problems).toEqual({});
    expect(dto.email).toBe('deepa@example.test');
    expect(dto.phone).toBe('9876543210');
  });

  it('refuses a bad email and phone with the shared sentences', async () => {
    const { problems } = await check(RegisterAgencyDto, {
      ...valid,
      email: 'dëepa@example.test',
      phone: '022 2345 6789',
    });
    expect(problems).toEqual({
      email: [EMAIL_MESSAGE],
      phone: [PHONE_MESSAGE],
    });
  });

  it('needs the email and clears an empty phone', async () => {
    const { dto, problems } = await check(RegisterAgencyDto, {
      ...valid,
      email: '',
      phone: '  ',
    });
    expect(problems).toEqual({ email: [EMAIL_MESSAGE] });
    expect(dto.phone).toBeNull();
  });
});

describe('ResendVerificationDto email (T-2441a)', () => {
  it('accepts a valid address and refuses a bad or empty one', async () => {
    expect(
      (await check(ResendVerificationDto, { email: 'Deepa@Example.test' }))
        .problems,
    ).toEqual({});
    for (const email of ['deepa@example', 'dëepa@example.test', '']) {
      expect((await check(ResendVerificationDto, { email })).problems).toEqual({
        email: [EMAIL_MESSAGE],
      });
    }
    expect((await check(ResendVerificationDto, {})).problems.email).toContain(
      EMAIL_MESSAGE,
    );
  });
});
