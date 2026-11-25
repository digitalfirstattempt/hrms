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

describe('ListJoiningsQuery.dropped (T-2362)', () => {
  it("reads 'true' as true", async () => {
    const { dto, errors } = await parse({ dropped: 'true' });
    expect(errors).toEqual([]);
    expect(dto.dropped).toBe(true);
  });

  it('keeps a boolean true sent by an in-process caller', async () => {
    const dto = plainToInstance(ListJoiningsQuery, { dropped: true });
    expect(await validate(dto)).toEqual([]);
    expect(dto.dropped).toBe(true);
  });

  it("reads 'false', '' and any other text as false, never an error", async () => {
    for (const value of ['false', '', 'yes', '1']) {
      const { dto, errors } = await parse({ dropped: value });
      expect(errors).toEqual([]);
      expect(dto.dropped).toBe(false);
    }
  });

  it('is left out when not sent', async () => {
    const { dto, errors } = await parse({});
    expect(errors).toEqual([]);
    expect(dto.dropped).toBeUndefined();
  });

  it('goes with the other filters and still refuses an unknown one', async () => {
    const ok = await parse({ dropped: 'true', month: '2026-11', q: 'dee' });
    expect(ok.errors).toEqual([]);
    const bad = await parse({ dropped: 'true', droppedBefore: 'x' });
    expect(bad.errors.map((e) => e.property)).toEqual(['droppedBefore']);
  });
});
