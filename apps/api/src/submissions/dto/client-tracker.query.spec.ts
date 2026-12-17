import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ClientTrackerQuery } from './client-tracker.query.js';

const ID = '1d2c3b4a-5f6e-4d7c-9b8a-6f5e4d3c2b1a';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ClientTrackerQuery, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    fields: Object.fromEntries(
      errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
    ),
  };
}

describe('ClientTrackerQuery (T-2465, T-2492)', () => {
  it('accepts no client: every client in scope (T-2492)', async () => {
    const { dto, fields } = await check({});
    expect(fields).toEqual({});
    expect(dto.clientId).toBeUndefined();
    expect(dto.requirementId).toBeUndefined();
  });

  it('accepts a requirement on its own (T-2492)', async () => {
    const { dto, fields } = await check({ requirementId: ID });
    expect(fields).toEqual({});
    expect(dto).toMatchObject({ requirementId: ID });
    expect(dto.clientId).toBeUndefined();
  });

  it('accepts a client with a requirement, search and paging', async () => {
    const { dto, fields } = await check({
      clientId: ID,
      requirementId: ID,
      q: ' deepa ',
      page: '2',
      pageSize: '10',
    });
    expect(fields).toEqual({});
    expect(dto).toMatchObject({
      clientId: ID,
      requirementId: ID,
      q: 'deepa',
      page: 2,
      pageSize: 10,
    });
  });

  it('refuses a client or requirement that is not a uuid', async () => {
    const { fields } = await check({ clientId: 'x', requirementId: 'y' });
    expect(fields).toEqual({
      clientId: ['Choose a valid client.'],
      requirementId: ['Choose a valid requirement.'],
    });
  });

  it('refuses an empty client: the web leaves the key out for all clients', async () => {
    const { fields } = await check({ clientId: '' });
    expect(fields).toEqual({ clientId: ['Choose a valid client.'] });
  });

  it('refuses an unknown filter', async () => {
    const { fields } = await check({ clientId: ID, stage: 'INTERVIEW' });
    expect(Object.keys(fields)).toEqual(['stage']);
  });
});
