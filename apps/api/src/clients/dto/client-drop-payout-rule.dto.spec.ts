import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateClientDto } from './create-client.dto.js';
import { UpdateClientDto } from './update-client.dto.js';

/** The sentences the global pipe would answer with, for a body. */
async function problems(
  dto: new () => object,
  body: unknown,
): Promise<string[]> {
  const errors = await validate(plainToInstance(dto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('dropPayoutRule on the client DTOs (T-2367)', () => {
  it.each(['ZERO', 'PRO_RATA', 'FULL'])('accepts %s', async (rule) => {
    expect(
      await problems(CreateClientDto, {
        name: 'Deepa Textiles',
        dropPayoutRule: rule,
      }),
    ).toEqual([]);
    expect(await problems(UpdateClientDto, { dropPayoutRule: rule })).toEqual(
      [],
    );
  });

  it('may be left out: the stored value stays (Pro rata on a new client)', async () => {
    expect(await problems(CreateClientDto, { name: 'Deepa Textiles' })).toEqual(
      [],
    );
    expect(await problems(UpdateClientDto, { name: 'Deepa' })).toEqual([]);
  });

  it('refuses another value, and null (a required column)', async () => {
    for (const value of ['HALF', 'pro_rata', 0, null]) {
      expect(
        await problems(UpdateClientDto, { dropPayoutRule: value }),
      ).toEqual(['Choose zero, pro rata or full.']);
    }
    expect(
      await problems(CreateClientDto, {
        name: 'Deepa Textiles',
        dropPayoutRule: 'NONE',
      }),
    ).toEqual(['Choose zero, pro rata or full.']);
  });
});
