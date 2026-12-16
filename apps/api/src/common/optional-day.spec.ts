import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { OptionalDay } from './optional-day.js';

class Dto {
  @OptionalDay('joining date', '2026-04-01')
  joinedOn?: string | null;
}

function check(value: unknown) {
  const dto = plainToInstance(Dto, { joinedOn: value });
  return { dto, errors: validateSync(dto) };
}
const messages = (value: unknown) =>
  check(value).errors.flatMap((e) => Object.values(e.constraints ?? {}));

describe('OptionalDay', () => {
  it('accepts a real date and trims it', () => {
    const { dto, errors } = check(' 2026-04-01 ');
    expect(errors).toHaveLength(0);
    expect(dto.joinedOn).toBe('2026-04-01');
  });

  it('accepts a leap day', () => {
    expect(check('2028-02-29').errors).toHaveLength(0);
  });

  it('turns an empty or blank string into null and accepts it', () => {
    for (const v of ['', '   ']) {
      const { dto, errors } = check(v);
      expect(errors).toHaveLength(0);
      expect(dto.joinedOn).toBeNull();
    }
  });

  it('accepts null and a missing value', () => {
    expect(check(null).errors).toHaveLength(0);
    expect(validateSync(plainToInstance(Dto, {}))).toHaveLength(0);
  });

  it('rejects the wrong shape with the format sentence', () => {
    for (const v of ['01-04-2026', '2026/04/01', '2026-4-1', '2026-04-01T10:00:00Z']) {
      expect(messages(v)).toContain('Enter the joining date as YYYY-MM-DD.');
    }
  });

  it('rejects an impossible date with the real-date sentence', () => {
    for (const v of ['2026-02-30', '2026-13-01', '2027-02-29']) {
      expect(messages(v)).toContain('Enter a real joining date as YYYY-MM-DD.');
    }
  });

  it('rejects a non-string value', () => {
    expect(check(20260401).errors.length).toBeGreaterThan(0);
  });
});
