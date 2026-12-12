import { describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { isUniqueViolation, isUniqueViolationOn } from './prisma-errors.js';

const known = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code,
    clientVersion: 'test',
    meta,
  });

describe('isUniqueViolation', () => {
  it('is true for P2002 only', () => {
    expect(isUniqueViolation(known('P2002'))).toBe(true);
    expect(isUniqueViolation(known('P2025'))).toBe(false);
  });

  it('is false for other errors and non-errors', () => {
    expect(isUniqueViolation(new Error('P2002'))).toBe(false);
    expect(isUniqueViolation({ code: 'P2002' })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation('P2002')).toBe(false);
  });
});

describe('isUniqueViolationOn', () => {
  it('matches the fragment in a target array, case-insensitively', () => {
    const err = known('P2002', { target: ['Invoice_Lines_key'] });
    expect(isUniqueViolationOn(err, 'invoice_lines_')).toBe(true);
    expect(isUniqueViolationOn(err, 'INVOICE_LINES_')).toBe(true);
  });

  it('matches a driver-adapter meta shape', () => {
    const err = known('P2002', {
      driverAdapterError: { cause: { constraint: { fields: ['email'] } } },
    });
    expect(isUniqueViolationOn(err, 'email')).toBe(true);
  });

  it('is false when the fragment is absent', () => {
    expect(
      isUniqueViolationOn(known('P2002', { target: ['a'] }), 'b'),
    ).toBe(false);
  });

  it('is false without meta', () => {
    expect(isUniqueViolationOn(known('P2002'), 'a')).toBe(false);
  });

  it('is false for a non-unique code even when meta matches', () => {
    expect(
      isUniqueViolationOn(known('P2003', { target: ['a'] }), 'a'),
    ).toBe(false);
    expect(isUniqueViolationOn(new Error('a'), 'a')).toBe(false);
  });
});
