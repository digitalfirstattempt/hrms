import { MAX_LEAVE_NAME_LENGTH } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateLeaveTypeDto,
  ListLeaveTypesQuery,
  UpdateLeaveTypeDto,
} from './leave-type.dto.js';

async function check<T extends object>(
  cls: new () => T,
  body: Record<string, unknown>,
) {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto);
  return { dto, errors };
}

const NAME = 'Enter a name for the leave type.';
const ALLOWANCE = 'The yearly allowance is a whole number of days, 1 to 366.';

function messagesOf(errors: { constraints?: Record<string, string> }[]) {
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('CreateLeaveTypeDto', () => {
  it('accepts a paid type with a cap and trims the name', async () => {
    const { dto, errors } = await check(CreateLeaveTypeDto, {
      name: '  Casual leave ',
      paid: true,
      yearlyAllowanceDays: 12,
    });
    expect(errors).toEqual([]);
    expect(dto.name).toBe('Casual leave');
    expect(dto.yearlyAllowanceDays).toBe(12);
  });

  it('accepts a type with no cap, whether the allowance is null or left out', async () => {
    expect(
      (await check(CreateLeaveTypeDto, { name: 'Unpaid', paid: false })).errors,
    ).toEqual([]);
    expect(
      (
        await check(CreateLeaveTypeDto, {
          name: 'Unpaid',
          paid: false,
          yearlyAllowanceDays: null,
        })
      ).errors,
    ).toEqual([]);
  });

  it('accepts the allowance limits of 1 and 366 days', async () => {
    for (const days of [1, 366]) {
      const { errors } = await check(CreateLeaveTypeDto, {
        name: 'Casual',
        paid: true,
        yearlyAllowanceDays: days,
      });
      expect(errors).toEqual([]);
    }
  });

  it('rejects a blank or missing name with the plain sentence', async () => {
    expect(
      messagesOf(
        (await check(CreateLeaveTypeDto, { name: '   ', paid: true })).errors,
      ),
    ).toContain(NAME);
    expect(
      messagesOf((await check(CreateLeaveTypeDto, { paid: true })).errors),
    ).toContain(NAME);
  });

  it('rejects a name that is not text or is too long', async () => {
    const number = await check(CreateLeaveTypeDto, { name: 7, paid: true });
    expect(messagesOf(number.errors)).toContain(NAME);

    const long = await check(CreateLeaveTypeDto, {
      name: 'x'.repeat(MAX_LEAVE_NAME_LENGTH + 1),
      paid: true,
    });
    expect(long.errors[0].constraints).toHaveProperty('maxLength');
  });

  it('asks whether the leave is paid when paid is not a boolean', async () => {
    const { errors } = await check(CreateLeaveTypeDto, {
      name: 'Casual',
      paid: 'yes',
    });
    expect(messagesOf(errors)).toContain('Say whether the leave is paid.');
  });

  it('rejects an allowance outside 1 to 366 or not a whole number', async () => {
    for (const days of [0, 367]) {
      const { errors } = await check(CreateLeaveTypeDto, {
        name: 'Casual',
        paid: true,
        yearlyAllowanceDays: days,
      });
      expect(messagesOf(errors)).toContain(ALLOWANCE);
    }
    const fraction = await check(CreateLeaveTypeDto, {
      name: 'Casual',
      paid: true,
      yearlyAllowanceDays: 1.5,
    });
    expect(messagesOf(fraction.errors)).toContain(ALLOWANCE);
  });
});

describe('UpdateLeaveTypeDto', () => {
  it('accepts an empty body, since every field is optional', async () => {
    const { errors } = await check(UpdateLeaveTypeDto, {});
    expect(errors).toEqual([]);
  });

  it('accepts a null allowance, which removes the cap', async () => {
    const { dto, errors } = await check(UpdateLeaveTypeDto, {
      yearlyAllowanceDays: null,
    });
    expect(errors).toEqual([]);
    expect(dto.yearlyAllowanceDays).toBeNull();
  });

  it('trims a new name and accepts paid and active flags', async () => {
    const { dto, errors } = await check(UpdateLeaveTypeDto, {
      name: ' Sick leave ',
      paid: false,
      active: false,
      yearlyAllowanceDays: 6,
    });
    expect(errors).toEqual([]);
    expect(dto.name).toBe('Sick leave');
    expect(dto.paid).toBe(false);
    expect(dto.active).toBe(false);
  });

  it('rejects a blank name, a name that is not text, and one that is too long', async () => {
    expect(
      messagesOf((await check(UpdateLeaveTypeDto, { name: '' })).errors),
    ).toContain(NAME);
    expect(
      messagesOf((await check(UpdateLeaveTypeDto, { name: 3 })).errors),
    ).toContain(NAME);
    const long = await check(UpdateLeaveTypeDto, {
      name: 'x'.repeat(MAX_LEAVE_NAME_LENGTH + 1),
    });
    expect(long.errors[0].constraints).toHaveProperty('maxLength');
  });

  it('rejects a non-boolean paid or active flag', async () => {
    expect(
      messagesOf((await check(UpdateLeaveTypeDto, { paid: 'no' })).errors),
    ).toContain('Say whether the leave is paid.');
    expect(
      messagesOf((await check(UpdateLeaveTypeDto, { active: 'no' })).errors),
    ).toContain('Say whether the leave type is in use.');
  });

  it('rejects an allowance outside 1 to 366', async () => {
    const { errors } = await check(UpdateLeaveTypeDto, {
      yearlyAllowanceDays: 400,
    });
    expect(messagesOf(errors)).toContain(ALLOWANCE);
  });
});

describe('ListLeaveTypesQuery', () => {
  it('lists all types when active is left out', async () => {
    const { dto, errors } = await check(ListLeaveTypesQuery, {});
    expect(errors).toEqual([]);
    expect(dto.active).toBeUndefined();
    expect(dto.page).toBe(1);
  });

  it('reads active from the strings true and false', async () => {
    expect(
      (await check(ListLeaveTypesQuery, { active: 'true' })).dto.active,
    ).toBe(true);
    expect(
      (await check(ListLeaveTypesQuery, { active: 'false' })).dto.active,
    ).toBe(false);
  });

  it('rejects an active value that is neither true nor false', async () => {
    const { errors } = await check(ListLeaveTypesQuery, { active: 'both' });
    expect(errors[0].constraints).toHaveProperty(
      'isBoolean',
      'active must be true or false.',
    );
  });
});
