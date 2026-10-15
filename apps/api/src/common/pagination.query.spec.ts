import { DEFAULT_PAGE_SIZE, MAX_PAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { PaginationQuery, pageArgs } from './pagination.query.js';

/** The query string arrives as text; the global pipe transforms it like this before it validates. */
async function check(raw: Record<string, string>) {
  const query = plainToInstance(PaginationQuery, raw);
  const errors = await validate(query);
  return {
    query,
    messages: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('PaginationQuery', () => {
  it('defaults to the first page of the default size', async () => {
    const { query, messages } = await check({});
    expect(messages).toEqual([]);
    expect(query.page).toBe(1);
    expect(query.pageSize).toBe(DEFAULT_PAGE_SIZE);
  });

  it('accepts page 1 and page MAX_PAGE', async () => {
    expect((await check({ page: '1' })).messages).toEqual([]);
    expect((await check({ page: String(MAX_PAGE) })).messages).toEqual([]);
  });

  it('rejects page 0 and below', async () => {
    expect((await check({ page: '0' })).messages).toEqual([
      'Page must be 1 or more.',
    ]);
    expect((await check({ page: '-3' })).messages).toEqual([
      'Page must be 1 or more.',
    ]);
  });

  it('rejects a page above MAX_PAGE with a sentence, however large', async () => {
    const message = `Page can be at most ${MAX_PAGE}.`;
    expect((await check({ page: String(MAX_PAGE + 1) })).messages).toEqual([
      message,
    ]);
    expect((await check({ page: '1e20' })).messages).toContain(message);
    expect((await check({ page: '99999999999999999999' })).messages).toContain(
      message,
    );
  });

  it('rejects a page that is not a whole number', async () => {
    expect((await check({ page: '1.5' })).messages).toContain(
      'Page must be a whole number.',
    );
    expect((await check({ page: 'abc' })).messages).toContain(
      'Page must be a whole number.',
    );
  });

  it('keeps skip small at the last allowed page', async () => {
    const { query } = await check({ page: String(MAX_PAGE), pageSize: '100' });
    expect(pageArgs(query)).toEqual({ skip: (MAX_PAGE - 1) * 100, take: 100 });
  });
});
