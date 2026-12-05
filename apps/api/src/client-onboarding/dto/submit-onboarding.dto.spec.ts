import {
  EMAIL_MESSAGE,
  GSTIN_CHECKSUM_MESSAGE,
  GSTIN_MESSAGE,
  PHONE_MESSAGE,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { SubmitOnboardingDto } from './submit-onboarding.dto.js';

/** Sentences by dotted path (`contacts.0.phone`), like the global pipe's `fields`. */
function flatten(
  errors: ValidationError[],
  prefix = '',
  out: Record<string, string[]> = {},
): Record<string, string[]> {
  for (const e of errors) {
    const path = prefix ? `${prefix}.${e.property}` : e.property;
    if (e.constraints) out[path] = Object.values(e.constraints);
    if (e.children?.length) flatten(e.children, path, out);
  }
  return out;
}

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(SubmitOnboardingDto, {
    companyName: 'Deepa Textiles Pvt Ltd',
    contacts: [{ name: 'Deepa' }],
    ...body,
  });
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, problems: flatten(errors) };
}

describe('SubmitOnboardingDto contact and tax fields (T-2441)', () => {
  it('normalises a contact mobile and upper-cases the GSTIN', async () => {
    const { dto, problems } = await check({
      gstin: '27aapfu0939f1zv',
      contacts: [
        {
          name: 'Deepa',
          phone: '+91 98765 43210',
          email: 'deepa@example.test',
        },
      ],
    });
    expect(problems).toEqual({});
    expect(dto.gstin).toBe('27AAPFU0939F1ZV');
    expect(dto.contacts[0]?.phone).toBe('9876543210');
  });

  it('refuses a landline, a bad email and a GSTIN with a bad check character', async () => {
    const { problems } = await check({
      gstin: '27AAPFU0939F1ZA',
      contacts: [{ name: 'Deepa', phone: '020 2345 6789', email: 'deepa@' }],
    });
    expect(problems).toEqual({
      gstin: [GSTIN_CHECKSUM_MESSAGE],
      'contacts.0.phone': [PHONE_MESSAGE],
      'contacts.0.email': [EMAIL_MESSAGE],
    });
  });

  it('refuses a short GSTIN with the shape sentence', async () => {
    expect((await check({ gstin: '27AAPFU0939' })).problems).toEqual({
      gstin: [GSTIN_MESSAGE],
    });
  });

  it('accepts a contact without phone or email and an empty GSTIN', async () => {
    const { dto, problems } = await check({
      gstin: '',
      contacts: [{ name: 'Deepa', phone: '', email: null }],
    });
    expect(problems).toEqual({});
    expect(dto.gstin).toBeNull();
    expect(dto.contacts[0]?.phone).toBeNull();
  });
});
