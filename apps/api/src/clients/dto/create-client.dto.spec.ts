import {
  GSTIN_CHECKSUM_MESSAGE,
  GSTIN_MESSAGE,
  GSTIN_STATE_MESSAGE,
  gstinCheckChar,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateClientDto } from './create-client.dto.js';
import { BillingSiteDto } from './site-billing.dto.js';
import { UpdateClientDto } from './update-client.dto.js';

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

const unlistedState = (() => {
  const first14 = '25AAPFU0939F1Z';
  return first14 + (gstinCheckChar(first14) ?? '');
})();

describe('CreateClientDto GSTIN (T-2441)', () => {
  it('accepts a lower-case GSTIN and stores it upper-case', async () => {
    const { dto, problems } = await check(CreateClientDto, {
      name: 'Deepa Textiles',
      gstin: ' 27aapfu0939f1zv ',
    });
    expect(problems).toEqual({});
    expect(dto.gstin).toBe('27AAPFU0939F1ZV');
  });

  it('refuses a bad shape, an unlisted state code and a bad check character', async () => {
    const cases: [string, string][] = [
      ['27AAPFU0939F1Z', GSTIN_MESSAGE],
      [unlistedState, GSTIN_STATE_MESSAGE],
      ['27AAPFU0939F1ZA', GSTIN_CHECKSUM_MESSAGE],
    ];
    for (const [gstin, message] of cases) {
      const { problems } = await check(CreateClientDto, {
        name: 'Deepa Textiles',
        gstin,
      });
      expect(problems).toEqual({ gstin: [message] });
    }
  });

  it('clears a GSTIN sent empty', async () => {
    const { dto, problems } = await check(CreateClientDto, {
      name: 'Deepa Textiles',
      gstin: '',
    });
    expect(problems).toEqual({});
    expect(dto.gstin).toBeNull();
  });
});

describe('UpdateClientDto GSTIN (T-2441)', () => {
  it('passes without a GSTIN, so a stored one is not re-checked', async () => {
    expect((await check(UpdateClientDto, { city: 'Pune' })).problems).toEqual(
      {},
    );
  });

  it('checks the GSTIN when it is sent', async () => {
    expect(
      (await check(UpdateClientDto, { gstin: '27AAPFU0939F1ZA' })).problems,
    ).toEqual({ gstin: [GSTIN_CHECKSUM_MESSAGE] });
  });
});

describe('BillingSiteDto GSTIN (T-2441)', () => {
  it('accepts a site GSTIN upper-cased and refuses a bad shape', async () => {
    const ok = await check(BillingSiteDto, { gstin: '27aapfu0939f1zv' });
    expect(ok.problems.gstin).toBeUndefined();
    expect(ok.dto.gstin).toBe('27AAPFU0939F1ZV');
    const bad = await check(BillingSiteDto, { gstin: '27AAPFU0939F1Z' });
    expect(bad.problems.gstin).toEqual([GSTIN_MESSAGE]);
  });

  it('leaves the state code and check character to the service, so a stored GSTIN can be re-sent', async () => {
    for (const gstin of ['27AAPFU0939F1ZA', unlistedState]) {
      const { problems } = await check(BillingSiteDto, { gstin });
      expect(problems.gstin).toBeUndefined();
    }
  });
});
