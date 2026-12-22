import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListLeadsQuery } from './list-leads.query.js';

const problems = async (query: object) =>
  (await validate(plainToInstance(ListLeadsQuery, query))).flatMap((e) =>
    Object.values(e.constraints ?? {}),
  );

describe('ListLeadsQuery days (T-2508)', () => {
  it('takes real days and refuses one that does not exist or is not a day', async () => {
    expect(
      await problems({ createdFrom: '2026-12-01', createdTo: '2026-12-31' }),
    ).toEqual([]);
    expect(
      await problems({ createdFrom: '2026-02-30', createdTo: 'x' }),
    ).toEqual(
      expect.arrayContaining([
        'Enter a real from date.',
        'Enter the to date as YYYY-MM-DD.',
      ]),
    );
  });
});
