import { EMAIL_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateOnboardingInviteDto } from './staff.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(CreateOnboardingInviteDto, body);
  const errors = await validate(dto, { whitelist: true });
  const problems = Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
  return { dto, problems };
}

describe('CreateOnboardingInviteDto email (T-2441a)', () => {
  it('keeps a valid address as typed, trimmed', async () => {
    const { dto, problems } = await check({ email: ' Deepa@Example.test ' });
    expect(problems).toEqual({});
    expect(dto.email).toBe('Deepa@Example.test');
  });

  it('refuses an address the shared rule refuses with its sentence', async () => {
    for (const email of ['dëepa@example.test', 'deepa@example', 'deepa']) {
      expect((await check({ email })).problems).toEqual({
        email: [EMAIL_MESSAGE],
      });
    }
  });

  it('needs no email: left out, empty or null sends no mail', async () => {
    expect((await check({})).problems).toEqual({});
    for (const email of ['', '  ', null]) {
      const { dto, problems } = await check({ email });
      expect(problems).toEqual({});
      expect(dto.email).toBeNull();
    }
  });
});
