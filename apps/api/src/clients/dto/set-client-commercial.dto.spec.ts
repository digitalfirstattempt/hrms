import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { FeeSlabDto } from './set-client-commercial.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(FeeSlabDto, body);
  return { dto, errors: await validate(dto) };
}

describe('FeeSlabDto (T-2410)', () => {
  it('a left-out field reads as null, so a percentage slab is not taken as having both', async () => {
    const { dto, errors } = await check({ basisPoints: 1000 });
    expect(errors).toEqual([]);
    expect(dto).toEqual({
      upToCtcPaise: null,
      flatPaise: null,
      basisPoints: 1000,
    });
  });

  it('an amount slab that leaves out basisPoints gets null there', async () => {
    const { dto } = await check({ upToCtcPaise: 500, flatPaise: 300 });
    expect(dto.basisPoints).toBeNull();
    expect(dto.flatPaise).toBe(300);
  });

  it('an explicit null stays null', async () => {
    const { dto, errors } = await check({
      upToCtcPaise: null,
      flatPaise: null,
      basisPoints: 5,
    });
    expect(errors).toEqual([]);
    expect(dto.flatPaise).toBeNull();
  });

  it('still rejects a zero fee', async () => {
    const { errors } = await check({ flatPaise: 0 });
    expect(errors.map((e) => e.property)).toEqual(['flatPaise']);
  });
});
