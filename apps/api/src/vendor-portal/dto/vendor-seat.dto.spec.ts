import { EMAIL_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateVendorSeatDto } from './vendor-seat.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(CreateVendorSeatDto, body);
  const errors = await validate(dto, { whitelist: true });
  const problems = Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
  return { dto, problems };
}

const valid = {
  name: 'Deepa',
  email: 'deepa@agency.example',
  password: 'long-enough',
};

describe('CreateVendorSeatDto email (T-2441a)', () => {
  it('stores the login email trimmed and lower-case', async () => {
    const { dto, problems } = await check({
      ...valid,
      email: ' Deepa@Agency.Example ',
    });
    expect(problems).toEqual({});
    expect(dto.email).toBe('deepa@agency.example');
  });

  it('refuses an address the shared rule refuses with its sentence', async () => {
    for (const email of ['deepa@agëncy.example', 'deepa@agency', 'deepa']) {
      expect((await check({ ...valid, email })).problems).toEqual({
        email: [EMAIL_MESSAGE],
      });
    }
  });

  it('needs the email: missing, empty or null', async () => {
    for (const email of [undefined, '', null]) {
      const { problems } = await check({ ...valid, email });
      expect(Object.keys(problems)).toEqual(['email']);
      expect(problems.email).toContain(EMAIL_MESSAGE);
    }
  });
});
