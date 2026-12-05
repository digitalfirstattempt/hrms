import {
  EMAIL_MESSAGE,
  GSTIN_CHECKSUM_MESSAGE,
  GSTIN_MESSAGE,
  GSTIN_STATE_MESSAGE,
  gstinCheckChar,
  isEmail as isSharedEmail,
  PAN_MESSAGE,
  PHONE_MESSAGE,
  PIN_MESSAGE,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { IsOptional, isEmail, validate } from 'class-validator';
import {
  IsEmailAddress,
  IsGstin,
  IsIndianPhone,
  IsPan,
  IsPin,
} from './contact-validators.js';

class Probe {
  @IsOptional()
  @IsIndianPhone()
  phone?: string | null;

  @IsOptional()
  @IsEmailAddress()
  email?: string | null;

  @IsOptional()
  @IsGstin()
  gstin?: string | null;

  @IsOptional()
  @IsPan()
  pan?: string | null;

  @IsOptional()
  @IsPan({ message: 'Enter the company PAN.' })
  companyPan?: string | null;

  @IsOptional()
  @IsPin()
  pin?: string | null;
}

class Required {
  @IsGstin()
  gstin: string;
}

/** The sentences by property. */
async function problems(body: object): Promise<Record<string, string[]>> {
  const errors = await validate(plainToInstance(Probe, body));
  return Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
}

describe('contact validators (T-2441)', () => {
  it('accept stored-form values', async () => {
    expect(
      await problems({
        phone: '9876543210',
        email: 'deepa@example.test',
        gstin: '27AAPFU0939F1ZV',
        pan: 'AAPFU0939F',
        companyPan: 'AAPFU0939F',
        pin: '100000',
      }),
    ).toEqual({});
  });

  it('skip null and undefined under @IsOptional, so an update checks a field only when sent', async () => {
    expect(await problems({})).toEqual({});
    expect(
      await problems({
        phone: null,
        email: null,
        gstin: null,
        pan: null,
        pin: null,
      }),
    ).toEqual({});
  });

  it('refuse each bad value with its sentence', async () => {
    expect(
      await problems({
        phone: '5876543210',
        email: 'deepa@example',
        gstin: 'XYZ',
        pan: 'AAAA99999A',
        companyPan: 'AAPFU0939',
        pin: '012345',
      }),
    ).toEqual({
      phone: [PHONE_MESSAGE],
      email: [EMAIL_MESSAGE],
      gstin: [GSTIN_MESSAGE],
      pan: [PAN_MESSAGE],
      companyPan: ['Enter the company PAN.'],
      pin: [PIN_MESSAGE],
    });
  });

  it('refuse a phone that is not in stored form (the field transform normalises first)', async () => {
    for (const phone of ['+91 98765 43210', '987654321', '98765432101', ''])
      expect((await problems({ phone })).phone).toEqual([PHONE_MESSAGE]);
  });

  it('refuse lower-case or padded PAN and GSTIN (the field transform upper-cases first)', async () => {
    expect((await problems({ pan: 'aapfu0939f' })).pan).toEqual([PAN_MESSAGE]);
    expect((await problems({ gstin: '27aapfu0939f1zv' })).gstin).toEqual([
      GSTIN_MESSAGE,
    ]);
    expect((await problems({ gstin: ' 27AAPFU0939F1ZV' })).gstin).toEqual([
      GSTIN_MESSAGE,
    ]);
  });

  it('name the GSTIN state code, then the check character', async () => {
    const first14 = '00AAPFU0939F1Z';
    const unlisted = first14 + (gstinCheckChar(first14) ?? '');
    expect((await problems({ gstin: unlisted })).gstin).toEqual([
      GSTIN_STATE_MESSAGE,
    ]);
    expect((await problems({ gstin: '27AAPFU0939F1ZA' })).gstin).toEqual([
      GSTIN_CHECKSUM_MESSAGE,
    ]);
  });

  it('refuse non-text values and a PIN of 5 or 7 digits', async () => {
    expect((await problems({ phone: 9876543210 })).phone).toEqual([
      PHONE_MESSAGE,
    ]);
    expect((await problems({ gstin: 27 })).gstin).toEqual([GSTIN_MESSAGE]);
    expect((await problems({ pin: '41100' })).pin).toEqual([PIN_MESSAGE]);
    expect((await problems({ pin: '4110011' })).pin).toEqual([PIN_MESSAGE]);
  });

  it('refuse an email with an underscore in the domain, as the web form does', async () => {
    expect(isSharedEmail('deepa@exa_mple.test')).toBe(false);
    expect((await problems({ email: 'deepa@exa_mple.test' })).email).toEqual([
      EMAIL_MESSAGE,
    ]);
  });

  it('refuse an email with spaces around it (the stored form is trimmed)', async () => {
    expect((await problems({ email: ' deepa@example.test' })).email).toEqual([
      EMAIL_MESSAGE,
    ]);
  });

  it('take only addresses class-validator isEmail also takes (shared rule is the stricter one)', () => {
    const samples = [
      'deepa@example.test',
      'deepa.k+jobs@mail.example.co.in',
      "o'deepa@example.test",
      'deepa_k-1@mail-1.example.test',
      `${'d'.repeat(64)}@example.test`,
      `deepa@${'a'.repeat(63)}.test`,
      'deepa@exa_mple.test',
      'deepa@example.t',
      'deepa@example.123',
      'deepa@-example.test',
      'deepa..k@example.test',
      'dée@example.test',
      'deepa@example',
      `d${'d'.repeat(64)}@example.test`,
    ];
    for (const email of samples) {
      if (isSharedEmail(email)) expect(isEmail(email)).toBe(true);
    }
    expect(samples.filter(isSharedEmail)).toHaveLength(6);
  });

  it('refuse a missing value on a required field', async () => {
    const errors = await validate(plainToInstance(Required, {}));
    expect(errors[0]?.constraints).toEqual({ isGstin: GSTIN_MESSAGE });
  });
});
