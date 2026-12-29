import { MAX_PAGE_SIZE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { VENDOR_SORTS, ListVendorsQuery } from './list-vendors.query.js';

const UUID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

function check(plain: Record<string, unknown>) {
  const query = plainToInstance(ListVendorsQuery, plain);
  const errors = validateSync(query, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const byField: Record<string, string[]> = {};
  for (const e of errors) {
    byField[e.property] = Object.values(e.constraints ?? {});
  }
  return { query, byField };
}

describe('ListVendorsQuery', () => {
  it('takes the name sort and leaves every filter undefined when empty', () => {
    const { query, byField } = check({});
    expect(byField).toEqual({});
    expect(query.sort).toBe('name');
    expect(query.page).toBe(1);
    for (const key of [
      'status',
      'verification',
      'specialty',
      'reviewDue',
      'filesWaiting',
      'ownerId',
      'recruiterId',
      'unmapped',
      'customField',
      'customValue',
    ] as const) {
      expect(query[key]).toBeUndefined();
    }
  });

  it('accepts a real status and rejects an unknown one', () => {
    expect(check({ status: 'ACTIVE' }).byField).toEqual({});
    expect(check({ status: 'DELETED' }).byField).toEqual({
      status: ['Choose a valid status.'],
    });
  });

  it('accepts a real verification status and rejects an unknown one', () => {
    expect(check({ verification: 'APPROVED' }).byField).toEqual({});
    expect(check({ verification: 'MAYBE' }).byField).toEqual({
      verification: ['Choose a valid verification status.'],
    });
  });

  it('accepts a real specialty and rejects an unknown one', () => {
    expect(check({ specialty: 'IT' }).byField).toEqual({});
    expect(check({ specialty: 'NOPE' }).byField).toEqual({
      specialty: ['Choose a valid specialty.'],
    });
  });

  it.each([
    ['reviewDue', 'Review due must be true or false.'],
    ['filesWaiting', 'Files waiting must be true or false.'],
    ['unmapped', 'Unmapped must be true or false.'],
  ] as const)(
    '%s turns "true" and "false" into booleans',
    (field, _message) => {
      expect(check({ [field]: 'true' }).query[field]).toBe(true);
      expect(check({ [field]: 'false' }).query[field]).toBe(false);
      expect(check({ [field]: true }).query[field]).toBe(true);
      expect(check({ [field]: 'true' }).byField).toEqual({});
    },
  );

  it.each([
    ['reviewDue', 'Review due must be true or false.'],
    ['filesWaiting', 'Files waiting must be true or false.'],
    ['unmapped', 'Unmapped must be true or false.'],
  ] as const)('%s rejects any other string', (field, message) => {
    for (const value of ['1', 'TRUE', 'yes', 'maybe']) {
      expect(check({ [field]: value }).byField).toEqual({ [field]: [message] });
    }
  });

  it('accepts UUIDs for ownerId and recruiterId and names the field when wrong', () => {
    expect(check({ ownerId: UUID, recruiterId: UUID }).byField).toEqual({});
    expect(
      check({ ownerId: 'not-a-uuid', recruiterId: 'not-a-uuid' }).byField,
    ).toEqual({
      ownerId: ['Choose a valid manager.'],
      recruiterId: ['Choose a valid recruiter.'],
    });
  });

  it('takes a custom field and its trimmed value, and names what is wrong (T-2427)', () => {
    const { query, byField } = check({
      customField: UUID,
      customValue: '  Day ',
    });
    expect(byField).toEqual({});
    expect(query.customValue).toBe('Day');
    expect(check({ customValue: '   ' }).query.customValue).toBeNull();
    expect(check({ customField: 'nope' }).byField).toEqual({
      customField: ['Choose a valid field.'],
    });
    expect(check({ customValue: 'x'.repeat(500) }).byField).toEqual({});
    expect(check({ customValue: 'x'.repeat(501) }).byField).toEqual({
      customValue: ['Keep the value to 500 characters.'],
    });
  });

  it('accepts every allowed sort and rejects anything else', () => {
    for (const sort of VENDOR_SORTS) {
      expect(check({ sort }).byField).toEqual({});
    }
    expect(check({ sort: '-code' }).query.sort).toBe('-code');
    // A performance-only sort is not valid here.
    for (const sort of ['supplied', 'name; DROP TABLE', 'Name']) {
      expect(check({ sort }).byField).toEqual({
        sort: ['Choose a valid sort order.'],
      });
    }
  });

  it('keeps the shared page rules', () => {
    expect(check({ page: '0' }).byField).toHaveProperty('page');
    expect(
      check({ pageSize: String(MAX_PAGE_SIZE + 1) }).byField,
    ).toHaveProperty('pageSize');
    expect(check({ page: '1', pageSize: '1' }).byField).toEqual({});
  });

  it('rejects a field it does not know', () => {
    expect(check({ foo: 'bar' }).byField).toHaveProperty('foo');
  });
});
