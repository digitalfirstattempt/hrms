import { EMAIL_MESSAGE, PHONE_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateClientContactDto } from './create-client-contact.dto.js';
import { UpdateClientContactDto } from './update-client-contact.dto.js';

async function check<T extends object>(
  cls: new () => T,
  body: Record<string, unknown>,
) {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const problems = Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
  return { dto, problems };
}

describe('CreateClientContactDto phone and email (T-2441)', () => {
  it('stores a mobile as its 10 digits and keeps a valid email', async () => {
    const { dto, problems } = await check(CreateClientContactDto, {
      name: 'Deepa',
      phone: '+91 98765 43210',
      email: 'Deepa@Example.test',
    });
    expect(problems).toEqual({});
    expect(dto.phone).toBe('9876543210');
    expect(dto.email).toBe('Deepa@Example.test');
  });

  it('accepts 0 and 91 prefixes', async () => {
    for (const phone of ['098765-43210', '919876543210']) {
      const { dto, problems } = await check(CreateClientContactDto, {
        name: 'Deepa',
        phone,
      });
      expect(problems).toEqual({});
      expect(dto.phone).toBe('9876543210');
    }
  });

  it('refuses a landline, a short number and a leading 5 with the mobile sentence', async () => {
    for (const phone of ['022 2345 6789', '98765', '5876543210']) {
      const { problems } = await check(CreateClientContactDto, {
        name: 'Deepa',
        phone,
      });
      expect(problems).toEqual({ phone: [PHONE_MESSAGE] });
    }
  });

  it('refuses a bad email with its sentence', async () => {
    const { problems } = await check(CreateClientContactDto, {
      name: 'Deepa',
      email: 'deepa@example',
    });
    expect(problems).toEqual({ email: [EMAIL_MESSAGE] });
  });

  it('clears phone and email sent empty or null', async () => {
    for (const value of ['', '  ', null]) {
      const { dto, problems } = await check(CreateClientContactDto, {
        name: 'Deepa',
        phone: value,
        email: value,
      });
      expect(problems).toEqual({});
      expect(dto.phone).toBeNull();
      expect(dto.email).toBeNull();
    }
  });
});

describe('UpdateClientContactDto (T-2441)', () => {
  it('passes without phone or email, so a stored landline is not re-checked', async () => {
    expect(
      (await check(UpdateClientContactDto, { designation: 'HR' })).problems,
    ).toEqual({});
  });

  it('checks the phone when it is sent', async () => {
    expect(
      (await check(UpdateClientContactDto, { phone: '022 2345 6789' }))
        .problems,
    ).toEqual({ phone: [PHONE_MESSAGE] });
  });
});
