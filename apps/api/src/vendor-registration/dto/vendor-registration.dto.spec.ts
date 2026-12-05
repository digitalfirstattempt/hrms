import { EMAIL_MESSAGE, PIN_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterVendorDto } from './vendor-registration.dto.js';

/** The sentences for one field (the rest of the body is not under test here). */
async function problemsOf(body: Record<string, unknown>, field: string) {
  const dto = plainToInstance(RegisterVendorDto, body);
  const errors = await validate(dto, { whitelist: true });
  const error = errors.find((e) => e.property === field);
  return { dto, problems: Object.values(error?.constraints ?? {}) };
}

describe('RegisterVendorDto contact email (T-2441a)', () => {
  it('stores a valid address trimmed and lower-case', async () => {
    const { dto, problems } = await problemsOf(
      { contactEmail: ' Contact@Agency.Example ' },
      'contactEmail',
    );
    expect(problems).toEqual([]);
    expect(dto.contactEmail).toBe('contact@agency.example');
  });

  it('refuses an address the shared rule refuses with its sentence', async () => {
    for (const contactEmail of ['contact@agëncy.example', 'contact@agency']) {
      expect(
        (await problemsOf({ contactEmail }, 'contactEmail')).problems,
      ).toEqual([EMAIL_MESSAGE]);
    }
  });

  it('asks for the address when it is empty or missing', async () => {
    for (const contactEmail of ['', undefined]) {
      expect(
        (await problemsOf({ contactEmail }, 'contactEmail')).problems,
      ).toContain('Enter your email address.');
    }
  });
});

describe('RegisterVendorDto base PIN (T-2441a)', () => {
  it('accepts a 6-digit PIN, trimmed', async () => {
    const { dto, problems } = await problemsOf(
      { basePin: ' 411001 ' },
      'basePin',
    );
    expect(problems).toEqual([]);
    expect(dto.basePin).toBe('411001');
  });

  it('refuses a short PIN, a leading 0, letters and empty with the shared sentence', async () => {
    for (const basePin of ['41100', '011001', '41100A', '', undefined]) {
      expect((await problemsOf({ basePin }, 'basePin')).problems).toEqual([
        PIN_MESSAGE,
      ]);
    }
  });
});
