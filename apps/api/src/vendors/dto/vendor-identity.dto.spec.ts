import {
  GSTIN_CHECKSUM_MESSAGE,
  GSTIN_MESSAGE,
  GSTIN_STATE_MESSAGE,
  gstinCheckChar,
  PAN_MESSAGE,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateVendorIdentityDto } from './vendor-identity.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(UpdateVendorIdentityDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const problems = Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
  return { dto, problems };
}

const COMPANY_PAN_MESSAGE =
  'Enter the company PAN as 5 letters, 4 digits and 1 letter.';
const unlistedState = (() => {
  const first14 = '25AAPFU0939F1Z';
  return first14 + (gstinCheckChar(first14) ?? '');
})();

describe('UpdateVendorIdentityDto PAN and GSTIN (T-2441)', () => {
  it('accepts lower case with spaces and stores the compact upper-case form', async () => {
    const { dto, problems } = await check({
      pan: 'aapfu 0939f',
      companyPan: 'aapfu-0939f',
      gstin: ' 27aapfu0939f1zv ',
    });
    expect(problems).toEqual({});
    expect(dto.pan).toBe('AAPFU0939F');
    expect(dto.companyPan).toBe('AAPFU0939F');
    expect(dto.gstin).toBe('27AAPFU0939F1ZV');
  });

  it('refuses a bad PAN with the shared sentence and a bad company PAN with its own', async () => {
    const { problems } = await check({
      pan: 'AAPF0939F',
      companyPan: '1APFU0939F',
    });
    expect(problems).toEqual({
      pan: [PAN_MESSAGE],
      companyPan: [COMPANY_PAN_MESSAGE],
    });
  });

  it('refuses a bad GSTIN shape, an unlisted state code and a bad check character', async () => {
    const cases: [string, string][] = [
      ['27AAPFU0939F1Z', GSTIN_MESSAGE],
      [unlistedState, GSTIN_STATE_MESSAGE],
      ['27AAPFU0939F1ZA', GSTIN_CHECKSUM_MESSAGE],
    ];
    for (const [gstin, message] of cases) {
      expect((await check({ gstin })).problems).toEqual({ gstin: [message] });
    }
  });

  it('checks nothing left out, so stored values are not re-checked', async () => {
    const { dto, problems } = await check({ bankName: 'Test Bank' });
    expect(problems).toEqual({});
    expect(dto.gstin).toBeUndefined();
    expect(dto.pan).toBeUndefined();
  });

  it('clears a field sent empty or null', async () => {
    const { dto, problems } = await check({ gstin: '', pan: null });
    expect(problems).toEqual({});
    expect(dto.gstin).toBeNull();
    expect(dto.pan).toBeNull();
  });
});
