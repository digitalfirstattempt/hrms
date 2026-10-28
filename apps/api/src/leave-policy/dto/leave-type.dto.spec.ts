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
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const messages = errors.flatMap((e) => Object.values(e.constraints ?? {}));
  return { dto, errors, messages, properties: errors.map((e) => e.property) };
}

const base = { name: 'Casual leave', paid: true, yearlyAllowanceDays: 12 };

describe.each([
  ['CreateLeaveTypeDto', CreateLeaveTypeDto],
  ['UpdateLeaveTypeDto', UpdateLeaveTypeDto],
] as const)('%s extras (T-762)', (_name, cls) => {
  it('accepts carry-forward, pro-rating and employee types', async () => {
    const { dto, errors } = await check(cls as new () => object, {
      ...base,
      carryForwardDays: 5,
      prorateFirstYear: true,
      appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'],
    });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({
      carryForwardDays: 5,
      prorateFirstYear: true,
      appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'],
    });
  });

  it('accepts the limits of carry-forward: 0 and 366', async () => {
    for (const carryForwardDays of [0, 366]) {
      expect(
        (await check(cls as new () => object, { ...base, carryForwardDays }))
          .errors,
      ).toEqual([]);
    }
  });

  it.each([-1, 367, 2.5, '5', null, true])(
    'refuses carry-forward %j with one sentence',
    async (carryForwardDays) => {
      const { messages, properties } = await check(cls as new () => object, {
        ...base,
        carryForwardDays,
      });
      // null and undefined skip validation (@IsOptional); the service decides
      if (carryForwardDays === null) {
        expect(properties).toEqual([]);
        return;
      }
      expect(properties).toEqual(['carryForwardDays']);
      expect(messages).toContain(
        'Carry-forward is a whole number of days, 0 to 366.',
      );
    },
  );

  it.each(['yes', 1, 'true'])('refuses pro-rating %j', async (value) => {
    const { messages, properties } = await check(cls as new () => object, {
      ...base,
      prorateFirstYear: value,
    });
    expect(properties).toEqual(['prorateFirstYear']);
    expect(messages).toEqual(['Say whether the first year is pro-rated.']);
  });

  it('refuses employee types that are not a list of known types, or repeat one', async () => {
    const notList = await check(cls as new () => object, {
      ...base,
      appliesToEmployeeTypes: 'INTERN',
    });
    expect(notList.messages).toContain('Employee types must be a list.');
    const unknown = await check(cls as new () => object, {
      ...base,
      appliesToEmployeeTypes: ['INTERN', 'BOSS'],
    });
    expect(unknown.messages).toEqual(['Choose valid employee types.']);
    const repeated = await check(cls as new () => object, {
      ...base,
      appliesToEmployeeTypes: ['INTERN', 'INTERN'],
    });
    expect(repeated.messages).toEqual(['List each employee type once.']);
  });

  it('accepts an empty employee type list: every type', async () => {
    const { errors } = await check(cls as new () => object, {
      ...base,
      appliesToEmployeeTypes: [],
    });
    expect(errors).toEqual([]);
  });

  it('refuses a field it does not know (whitelist)', async () => {
    const { properties } = await check(cls as new () => object, {
      ...base,
      owner: 'x',
    });
    expect(properties).toEqual(['owner']);
  });
});

describe('CreateLeaveTypeDto', () => {
  it('needs a name and paid', async () => {
    const { properties } = await check(CreateLeaveTypeDto, {});
    expect(properties.sort()).toEqual(['name', 'paid']);
  });

  it('trims the name and keeps the extras optional', async () => {
    const { dto, errors } = await check(CreateLeaveTypeDto, {
      name: '  Casual  ',
      paid: false,
    });
    expect(errors).toEqual([]);
    expect(dto.name).toBe('Casual');
    expect(dto.carryForwardDays).toBeUndefined();
  });

  it('refuses a blank name with its own sentence', async () => {
    const { messages } = await check(CreateLeaveTypeDto, {
      name: '   ',
      paid: true,
    });
    expect(messages).toContain('Enter a name for the leave type.');
  });

  it.each([0, 367, 1.5])('refuses a yearly allowance of %j', async (days) => {
    const { messages } = await check(CreateLeaveTypeDto, {
      ...base,
      yearlyAllowanceDays: days,
    });
    expect(messages).toContain(
      'The yearly allowance is a whole number of days, 1 to 366.',
    );
  });
});

describe('UpdateLeaveTypeDto', () => {
  it('accepts an empty body and a null allowance (removes the cap)', async () => {
    expect((await check(UpdateLeaveTypeDto, {})).errors).toEqual([]);
    expect(
      (await check(UpdateLeaveTypeDto, { yearlyAllowanceDays: null })).errors,
    ).toEqual([]);
  });

  it('refuses a non-boolean active flag', async () => {
    const { messages } = await check(UpdateLeaveTypeDto, { active: 'no' });
    expect(messages).toEqual(['Say whether the leave type is in use.']);
  });
});

describe('ListLeaveTypesQuery', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])('reads active=%s as a boolean', async (raw, expected) => {
    const { dto, errors } = await check(ListLeaveTypesQuery, { active: raw });
    expect(errors).toEqual([]);
    expect(dto.active).toBe(expected);
  });

  it('leaves the filter off when it is not given', async () => {
    const { dto, errors } = await check(ListLeaveTypesQuery, {});
    expect(errors).toEqual([]);
    expect(dto.active).toBeUndefined();
  });

  it('refuses anything else for active', async () => {
    const { messages } = await check(ListLeaveTypesQuery, { active: 'maybe' });
    expect(messages).toEqual(['active must be true or false.']);
  });
});
