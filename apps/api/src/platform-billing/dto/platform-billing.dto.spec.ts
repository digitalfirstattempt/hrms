import {
  GSTIN_CHECKSUM_MESSAGE,
  GSTIN_MESSAGE,
  GSTIN_STATE_MESSAGE,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  UpdateBillingDetailsDto,
  UpdateSellerProfileDto,
} from './platform-billing.dto.js';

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

const seller = { legalName: 'Deepa Platform Pvt Ltd', address: 'Pune' };

describe('UpdateBillingDetailsDto GSTIN (T-2441a)', () => {
  it('stores a valid GSTIN trimmed and upper-case', async () => {
    const { dto, problems } = await check(UpdateBillingDetailsDto, {
      gstin: ' 27aapfu0939f1zv ',
    });
    expect(problems).toEqual({});
    expect(dto.gstin).toBe('27AAPFU0939F1ZV');
  });

  it('names the first thing wrong: shape, state code, check character', async () => {
    const cases: [string, string][] = [
      ['27AAPFU0939F1Z', GSTIN_MESSAGE],
      ['00AAPFU0939F1ZV', GSTIN_STATE_MESSAGE],
      ['27AAPFU0939F1ZW', GSTIN_CHECKSUM_MESSAGE],
    ];
    for (const [gstin, message] of cases) {
      expect(
        (await check(UpdateBillingDetailsDto, { gstin })).problems,
      ).toEqual({ gstin: [message] });
    }
  });

  it('leaves it out or clears it on empty and null', async () => {
    expect((await check(UpdateBillingDetailsDto, {})).problems).toEqual({});
    for (const gstin of ['', '  ', null]) {
      const { dto, problems } = await check(UpdateBillingDetailsDto, { gstin });
      expect(problems).toEqual({});
      expect(dto.gstin).toBeNull();
    }
  });
});

describe('UpdateSellerProfileDto GSTIN (T-2441a)', () => {
  it('accepts a valid GSTIN', async () => {
    const { dto, problems } = await check(UpdateSellerProfileDto, {
      ...seller,
      gstin: '27aapfu0939f1zv',
    });
    expect(problems).toEqual({});
    expect(dto.gstin).toBe('27AAPFU0939F1ZV');
  });

  it('refuses a bad state code or check character with its sentence', async () => {
    expect(
      (
        await check(UpdateSellerProfileDto, {
          ...seller,
          gstin: '00AAPFU0939F1ZV',
        })
      ).problems,
    ).toEqual({ gstin: [GSTIN_STATE_MESSAGE] });
    expect(
      (
        await check(UpdateSellerProfileDto, {
          ...seller,
          gstin: '27AAPFU0939F1ZW',
        })
      ).problems,
    ).toEqual({ gstin: [GSTIN_CHECKSUM_MESSAGE] });
  });

  it('needs the GSTIN: empty gets the shape sentence', async () => {
    expect(
      (await check(UpdateSellerProfileDto, { ...seller, gstin: '' })).problems,
    ).toEqual({ gstin: [GSTIN_MESSAGE] });
  });
});
