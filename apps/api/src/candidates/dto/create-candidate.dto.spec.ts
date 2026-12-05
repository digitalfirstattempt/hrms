import { EMAIL_MESSAGE, PHONE_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CheckDuplicatesQuery } from './check-duplicates.query.js';
import { CreateCandidateDto } from './create-candidate.dto.js';
import { UpdateCandidateDto } from './update-candidate.dto.js';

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

describe('CreateCandidateDto phone and email (T-2441a)', () => {
  it('stores the phone as 10 digits and the email trimmed and lower-case', async () => {
    const { dto, problems } = await check(CreateCandidateDto, {
      name: 'Deepa',
      phone: '+91 98765 43210',
      email: '  Deepa@Example.TEST ',
    });
    expect(problems).toEqual({});
    expect(dto.phone).toBe('9876543210');
    expect(dto.email).toBe('deepa@example.test');
  });

  it('refuses a non-ASCII letter, a missing TLD and spaces with the shared sentence', async () => {
    for (const email of [
      'dëepa@example.test',
      'deepa@example',
      'de pa@x.test',
    ]) {
      const { problems } = await check(CreateCandidateDto, {
        name: 'Deepa',
        phone: '9876543210',
        email,
      });
      expect(problems).toEqual({ email: [EMAIL_MESSAGE] });
    }
  });

  it('refuses a landline or a short number with the mobile sentence', async () => {
    for (const phone of ['022 2345 6789', '98765', '5876543210']) {
      const { problems } = await check(CreateCandidateDto, {
        name: 'Deepa',
        phone,
      });
      expect(problems).toEqual({ phone: [PHONE_MESSAGE] });
    }
  });

  it('needs the phone', async () => {
    const { problems } = await check(CreateCandidateDto, { name: 'Deepa' });
    expect(problems.phone).toContain(PHONE_MESSAGE);
  });

  it('clears an email sent empty or null', async () => {
    for (const email of ['', '   ', null]) {
      const { dto, problems } = await check(CreateCandidateDto, {
        name: 'Deepa',
        phone: '9876543210',
        email,
      });
      expect(problems).toEqual({});
      expect(dto.email).toBeNull();
    }
  });
});

describe('UpdateCandidateDto (T-2441a)', () => {
  it('passes without phone or email, so a stored older address is not re-checked', async () => {
    expect(
      (await check(UpdateCandidateDto, { currentCompany: 'Deepa Pvt Ltd' }))
        .problems,
    ).toEqual({});
  });

  it('checks the email when it is sent', async () => {
    expect(
      (await check(UpdateCandidateDto, { email: 'dëepa@example.test' }))
        .problems,
    ).toEqual({ email: [EMAIL_MESSAGE] });
  });
});

describe('CheckDuplicatesQuery (T-2441a)', () => {
  it('accepts a phone, an email or both', async () => {
    expect(
      (await check(CheckDuplicatesQuery, { phone: '09876543210' })).problems,
    ).toEqual({});
    const { dto, problems } = await check(CheckDuplicatesQuery, {
      email: ' Deepa@Example.test',
    });
    expect(problems).toEqual({});
    expect(dto.email).toBe('deepa@example.test');
  });

  it('refuses a bad phone or email with the shared sentences', async () => {
    expect(
      (await check(CheckDuplicatesQuery, { phone: '12345' })).problems,
    ).toEqual({ phone: [PHONE_MESSAGE] });
    expect(
      (await check(CheckDuplicatesQuery, { email: 'dëepa@example.test' }))
        .problems,
    ).toEqual({ email: [EMAIL_MESSAGE] });
  });

  it('asks for something to check when both are missing', async () => {
    expect((await check(CheckDuplicatesQuery, {})).problems.phone).toContain(
      'Enter a phone number or an email to check.',
    );
  });
});
