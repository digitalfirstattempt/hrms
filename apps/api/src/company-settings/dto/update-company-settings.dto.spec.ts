import {
  GSTIN_CHECKSUM_MESSAGE,
  GSTIN_MESSAGE,
  GSTIN_STATE_MESSAGE,
  gstinCheckChar,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateCompanySettingsDto } from './update-company-settings.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(UpdateCompanySettingsDto, body);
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

describe('UpdateCompanySettingsDto GSTIN (T-2441)', () => {
  it('accepts a lower-case GSTIN with spaces and stores it upper-case', async () => {
    const { dto, problems } = await check({
      gstin: ' 27aapfu0939f1zv ',
      state: 'Maharashtra',
    });
    expect(problems).toEqual({});
    expect(dto.gstin).toBe('27AAPFU0939F1ZV');
  });

  it('refuses a bad shape, an unlisted state code and a bad check character, one sentence each', async () => {
    const cases: [string, string][] = [
      ['27AAPFU0939F1Z', GSTIN_MESSAGE],
      [unlistedState, GSTIN_STATE_MESSAGE],
      ['27AAPFU0939F1ZA', GSTIN_CHECKSUM_MESSAGE],
    ];
    for (const [gstin, message] of cases) {
      const { problems } = await check({ gstin, state: 'Maharashtra' });
      expect(problems).toEqual({ gstin: [message] });
    }
  });

  it('requires the GSTIN: left out or empty, it is refused', async () => {
    const missing = await check({ state: 'Maharashtra' });
    expect(missing.problems.gstin).toContain("Enter your agency's GSTIN.");
    const empty = await check({ gstin: '', state: 'Maharashtra' });
    expect(empty.problems).toEqual({ gstin: [GSTIN_MESSAGE] });
  });
});
