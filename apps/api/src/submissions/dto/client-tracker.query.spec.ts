import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CLIENT_TRACKER_SORTS,
  ClientTrackerOptionsQuery,
  ClientTrackerQuery,
  ClientTrackerRequirementOptionsQuery,
  ExportClientTrackerQuery,
} from './client-tracker.query.js';

const ID = '1d2c3b4a-5f6e-4d7c-9b8a-6f5e4d3c2b1a';

async function check<T extends object = ClientTrackerQuery>(
  query: Record<string, unknown>,
  type: new () => T = ClientTrackerQuery as unknown as new () => T,
) {
  const dto = plainToInstance(type, query);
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

describe('ClientTrackerQuery filters and sort (T-2503)', () => {
  it('sorts newest put forward first unless asked', async () => {
    expect((await check({})).dto.sort).toBe('-createdAt');
  });

  it.each(CLIENT_TRACKER_SORTS)('accepts the sort %s', async (sort) => {
    expect((await check({ sort })).fields).toEqual({});
  });

  it.each(['latestInterview', '--name', 'candidate.name', ''])(
    'refuses the sort %j',
    async (sort) => {
      expect((await check({ sort })).fields).toEqual({
        sort: ['Choose a valid sort order.'],
      });
    },
  );

  it('accepts every filter, trimming the qualification', async () => {
    const { dto, fields } = await check({
      ownerId: ID,
      qualification: ' B.Com ',
      experience: 'FRESHER',
      interviewFrom: '2026-12-01',
      interviewTo: '2026-12-31',
      form: 'NOT_FILLED',
    });
    expect(fields).toEqual({});
    expect(dto.qualification).toBe('B.Com');
  });

  it('refuses unknown choices, a bad id and too long text', async () => {
    const { fields } = await check({
      ownerId: 'x',
      experience: 'SENIOR',
      form: 'yes',
      qualification: 'x'.repeat(101),
    });
    expect(fields).toEqual({
      ownerId: ['Choose a valid person.'],
      experience: ['Choose fresher or experienced.'],
      form: ['Choose filled or not filled.'],
      qualification: ['Qualification can be at most 100 characters.'],
    });
  });

  it('refuses an impossible day and a day in another format', async () => {
    const { fields } = await check({
      interviewFrom: '2026-02-31',
      interviewTo: '31-12-2026',
    });
    expect(fields.interviewFrom).toEqual(['Enter a real first interview day.']);
    expect(fields.interviewTo).toContain(
      'Enter the last interview day as YYYY-MM-DD.',
    );
  });
});

describe('ClientTrackerQuery ranges and vendor (T-2512)', () => {
  const RANGES = [
    ['interviewFrom', 'interviewTo', 'interview day'],
    ['filledFrom', 'filledTo', 'form day'],
    ['dobFrom', 'dobTo', 'birth date'],
  ] as const;

  it.each(RANGES)('%s to %s: one day, either end alone', async (from, to) => {
    for (const query of [
      { [from]: '2026-12-01', [to]: '2026-12-01' },
      { [from]: '2026-12-01', [to]: '2026-12-31' },
      { [from]: '2026-12-01' },
      { [to]: '2026-12-01' },
    ]) {
      expect((await check(query)).fields).toEqual({});
    }
  });

  it.each(RANGES)('refuses %s after %s', async (from, to, noun) => {
    const { fields } = await check({
      [from]: '2026-12-02',
      [to]: '2026-12-01',
    });
    expect(fields).toEqual({
      [from]: [`The first ${noun} must be on or before the last one.`],
    });
  });

  it.each(RANGES)('refuses an impossible %s and %s', async (from, to, noun) => {
    const { fields } = await check({
      [from]: '2026-02-31',
      [to]: '2026-02-30',
    });
    expect(fields).toEqual({
      [from]: [`Enter a real first ${noun}.`],
      [to]: [`Enter a real last ${noun}.`],
    });
    const other = await check({ [from]: '1-2-2026', [to]: 'x' });
    expect(other.fields[from]).toContain(
      `Enter the first ${noun} as YYYY-MM-DD.`,
    );
    expect(other.fields[to]).toContain(`Enter the last ${noun} as YYYY-MM-DD.`);
  });

  it('takes a vendor by id only', async () => {
    expect((await check({ vendorId: ID })).fields).toEqual({});
    expect((await check({ vendorId: 'x' })).fields).toEqual({
      vendorId: ['Choose a valid vendor.'],
    });
  });

  it('the export takes the same filters and order, and no page', async () => {
    const { dto, fields } = await check<ExportClientTrackerQuery>(
      { clientId: ID, dobFrom: '2000-01-01', q: ' deepa ' },
      ExportClientTrackerQuery,
    );
    expect(fields).toEqual({});
    expect(dto).toMatchObject({ q: 'deepa', sort: '-createdAt' });
    const paged = await check({ page: '2' }, ExportClientTrackerQuery);
    expect(Object.keys(paged.fields)).toEqual(['page']);
    const back = await check(
      { filledFrom: '2026-12-02', filledTo: '2026-12-01' },
      ExportClientTrackerQuery,
    );
    expect(Object.keys(back.fields)).toEqual(['filledFrom']);
  });
});

describe('the tracker pickers (T-2503)', () => {
  it('take a search, a page and one id', async () => {
    const { dto, fields } = await check(
      { q: ' deepa ', page: '2', id: ID },
      ClientTrackerOptionsQuery,
    );
    expect(fields).toEqual({});
    expect(dto).toMatchObject({ q: 'deepa', page: 2, id: ID });
  });

  it('refuse a bad id', async () => {
    const { fields } = await check({ id: 'x' }, ClientTrackerOptionsQuery);
    expect(fields).toEqual({ id: ['Choose a valid option.'] });
  });

  it('take a client for the positions only', async () => {
    const ok = await check(
      { clientId: ID },
      ClientTrackerRequirementOptionsQuery,
    );
    expect(ok.fields).toEqual({});
    const bad = await check(
      { clientId: 'x' },
      ClientTrackerRequirementOptionsQuery,
    );
    expect(bad.fields).toEqual({ clientId: ['Choose a valid client.'] });
    const other = await check({ clientId: ID }, ClientTrackerOptionsQuery);
    expect(Object.keys(other.fields)).toEqual(['clientId']);
  });
});
