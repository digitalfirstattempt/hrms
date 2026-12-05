import { EMAIL_MESSAGE, PHONE_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateClientInquiryDto } from './create-client-inquiry.dto.js';
import { CreateClientProspectDto } from './create-client-prospect.dto.js';
import { PublicClientInquiryDto } from './public-client-inquiry.dto.js';
import { UpdateClientProspectDto } from './update-client-prospect.dto.js';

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

const prospect = { company: 'Deepa Textiles', source: 'MANUAL' };
const inquiry = { source: 'WEBSITE', name: 'Deepa', message: 'Need 5 people' };
const publicInquiry = { name: 'Deepa', message: 'Need 5', formStamp: 's' };

describe('Client prospect and inquiry phone and email (T-2441a)', () => {
  const cases: [new () => object, Record<string, unknown>][] = [
    [CreateClientProspectDto, prospect],
    [CreateClientInquiryDto, inquiry],
    [PublicClientInquiryDto, publicInquiry],
  ];

  it.each(cases)(
    '%o stores a mobile as 10 digits and keeps a valid email as given',
    async (cls, base) => {
      const { dto, problems } = await check(cls, {
        ...base,
        email: ' Deepa@Example.test ',
        phone: '+91 98765 43210',
      });
      expect(problems).toEqual({});
      expect(dto).toMatchObject({
        email: 'Deepa@Example.test',
        phone: '9876543210',
      });
    },
  );

  it.each(cases)(
    '%o refuses a bad email and a landline with the shared sentences',
    async (cls, base) => {
      const { problems } = await check(cls, {
        ...base,
        email: 'dëepa@example.test',
        phone: '022 2345 6789',
      });
      expect(problems).toEqual({
        email: [EMAIL_MESSAGE],
        phone: [PHONE_MESSAGE],
      });
    },
  );

  it.each(cases)(
    '%o clears empty or null phone and email',
    async (cls, base) => {
      for (const value of ['', '  ', null]) {
        const { dto, problems } = await check(cls, {
          ...base,
          email: value,
          phone: value,
        });
        expect(problems).toEqual({});
        expect(dto).toMatchObject({ email: null, phone: null });
      }
    },
  );
});

describe('UpdateClientProspectDto (T-2441a)', () => {
  it('passes without phone or email, so stored values are not re-checked', async () => {
    expect(
      (await check(UpdateClientProspectDto, { industry: 'BFSI' })).problems,
    ).toEqual({});
  });

  it('checks phone and email when sent', async () => {
    expect(
      (
        await check(UpdateClientProspectDto, {
          email: 'deepa@example',
          phone: '12345',
        })
      ).problems,
    ).toEqual({ email: [EMAIL_MESSAGE], phone: [PHONE_MESSAGE] });
  });
});
