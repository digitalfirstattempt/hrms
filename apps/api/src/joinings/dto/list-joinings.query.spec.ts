import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListJoiningsQuery } from './list-joinings.query.js';

async function parse(query: Record<string, string>) {
  const dto = plainToInstance(ListJoiningsQuery, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, errors };
}

describe('ListJoiningsQuery.joined (T-2361)', () => {
  it("reads 'true' as true", async () => {
    const { dto, errors } = await parse({ joined: 'true' });
    expect(errors).toEqual([]);
    expect(dto.joined).toBe(true);
  });

  it("reads 'false' and any other text as false", async () => {
    expect((await parse({ joined: 'false' })).dto.joined).toBe(false);
    expect((await parse({ joined: 'yes' })).dto.joined).toBe(false);
  });

  it('is left out when not sent', async () => {
    const { dto, errors } = await parse({});
    expect(errors).toEqual([]);
    expect(dto.joined).toBeUndefined();
  });
});
