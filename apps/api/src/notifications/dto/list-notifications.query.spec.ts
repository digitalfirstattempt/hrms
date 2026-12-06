import { describe, expect, it } from 'vitest';
import { NOTIFICATION_KINDS } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  KINDS_QUERY_DOC,
  ListNotificationsQuery,
  toKindList,
} from './list-notifications.query.js';

const A = NOTIFICATION_KINDS[0]!;
const B = NOTIFICATION_KINDS[1]!;

async function parse(plain: Record<string, unknown>) {
  const query = plainToInstance(ListNotificationsQuery, plain);
  const errors = await validate(query);
  const messages = errors.flatMap((e) => Object.values(e.constraints ?? {}));
  return { query, messages };
}

describe('toKindList', () => {
  it('splits a comma string', () => {
    expect(toKindList({ value: 'A,B' })).toEqual(['A', 'B']);
  });
  it('turns one value into a one-element list', () => {
    expect(toKindList({ value: 'A' })).toEqual(['A']);
  });
  it('drops empty parts', () => {
    expect(toKindList({ value: '' })).toEqual([]);
    expect(toKindList({ value: 'A,,B,' })).toEqual(['A', 'B']);
  });
  it('trims the space around a comma', () => {
    expect(toKindList({ value: 'A, B' })).toEqual(['A', 'B']);
    expect(toKindList({ value: ' A ,  ' })).toEqual(['A']);
  });
  it('passes a repeated key (an array) and anything else through unchanged', () => {
    const list = ['A', 'B'];
    expect(toKindList({ value: list })).toBe(list);
    expect(toKindList({ value: 5 })).toBe(5);
    expect(toKindList({ value: undefined })).toBeUndefined();
  });
});

describe('ListNotificationsQuery', () => {
  it('accepts an empty query with the page defaults', async () => {
    const { query, messages } = await parse({});
    expect(messages).toEqual([]);
    expect(query.unread).toBeUndefined();
    expect(query.kind).toBeUndefined();
    expect(query.kinds).toBeUndefined();
    expect(query.page).toBe(1);
  });

  describe('unread', () => {
    it("reads 'true' and 'false' as booleans", async () => {
      expect((await parse({ unread: 'true' })).query.unread).toBe(true);
      expect((await parse({ unread: 'false' })).query.unread).toBe(false);
      expect((await parse({ unread: 'true' })).messages).toEqual([]);
    });
    it.each(['yes', '1', 'TRUE', ''])('rejects %j', async (value) => {
      expect((await parse({ unread: value })).messages).toEqual([
        'Unread must be true or false.',
      ]);
    });
  });

  describe('kind', () => {
    it('accepts a listed kind', async () => {
      const { query, messages } = await parse({ kind: A });
      expect(messages).toEqual([]);
      expect(query.kind).toBe(A);
    });
    it('rejects an unknown kind with one sentence', async () => {
      expect((await parse({ kind: 'NOT_A_KIND' })).messages).toEqual([
        'Choose a notification kind from the list.',
      ]);
    });
  });

  describe('kinds', () => {
    it('reads a comma string and a repeated key', async () => {
      const comma = await parse({ kinds: `${A},${B}` });
      expect(comma.messages).toEqual([]);
      expect(comma.query.kinds).toEqual([A, B]);
      const repeated = await parse({ kinds: [A, B] });
      expect(repeated.messages).toEqual([]);
      expect(repeated.query.kinds).toEqual([A, B]);
    });
    it('reads a single kind as a one-element list', async () => {
      expect((await parse({ kinds: A })).query.kinds).toEqual([A]);
    });
    it('reads an empty value as an empty list that passes', async () => {
      const { query, messages } = await parse({ kinds: '' });
      expect(messages).toEqual([]);
      expect(query.kinds).toEqual([]);
    });
    it('accepts a space after a comma', async () => {
      const { query, messages } = await parse({ kinds: `${A}, ${B}` });
      expect(messages).toEqual([]);
      expect(query.kinds).toEqual([A, B]);
    });
    it('rejects an unknown member', async () => {
      expect((await parse({ kinds: `${A},NOPE` })).messages).toEqual([
        'Choose notification kinds from the list.',
      ]);
    });
    it('rejects a value that is neither a string nor a list', async () => {
      expect((await parse({ kinds: 5 })).messages).toContain(
        'Choose notification kinds from the list.',
      );
      expect((await parse({ kinds: {} })).messages).toContain(
        'Choose notification kinds from the list.',
      );
    });
    it('allows as many entries as there are kinds, and no more', async () => {
      const exact = Array.from({ length: NOTIFICATION_KINDS.length }, () => A);
      expect((await parse({ kinds: exact })).messages).toEqual([]);
      const over = [...exact, A];
      expect((await parse({ kinds: over })).messages).toEqual([
        'Choose fewer notification kinds.',
      ]);
    });
  });

  it('documents kinds with the shared list', () => {
    expect(KINDS_QUERY_DOC.enum).toBe(NOTIFICATION_KINDS);
    expect(KINDS_QUERY_DOC.isArray).toBe(true);
  });
});

describe('ListNotificationsQuery, gaps (r2-11)', () => {
  const SENTENCE = 'Choose notification kinds from the list.';

  it('rejects a list member that is not a string, with the one sentence', async () => {
    expect((await parse({ kinds: [A, 5] })).messages).toEqual([SENTENCE]);
  });

  it('does not split an element of a repeated key at a comma, and rejects it', async () => {
    const { query, messages } = await parse({ kinds: [`${A},${B}`] });
    expect(query.kinds).toEqual([`${A},${B}`]);
    expect(messages).toEqual([SENTENCE]);
  });

  it('reads white space only, and a bare comma, as an empty list', async () => {
    for (const value of ['   ', ',', ' , ,']) {
      const { query, messages } = await parse({ kinds: value });
      expect(messages).toEqual([]);
      expect(query.kinds).toEqual([]);
    }
  });

  it('accepts a real boolean for unread from a non-query source', async () => {
    const yes = await parse({ unread: true });
    expect(yes.messages).toEqual([]);
    expect(yes.query.unread).toBe(true);
    const no = await parse({ unread: false });
    expect(no.messages).toEqual([]);
    expect(no.query.unread).toBe(false);
  });

  it('rejects a number for unread', async () => {
    expect((await parse({ unread: 1 })).messages).toEqual([
      'Unread must be true or false.',
    ]);
  });

  it('keeps kind and kinds when both are given', async () => {
    const { query, messages } = await parse({ kind: A, kinds: [A, B] });
    expect(messages).toEqual([]);
    expect(query.kind).toBe(A);
    expect(query.kinds).toEqual([A, B]);
  });

  it('rejects a bad kind and bad kinds together, one sentence each', async () => {
    const { messages } = await parse({ kind: 'NOPE', kinds: 'NOPE' });
    expect(messages.sort()).toEqual(
      ['Choose a notification kind from the list.', SENTENCE].sort(),
    );
  });
});
