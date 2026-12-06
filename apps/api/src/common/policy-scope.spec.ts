import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  EMPLOYEE_TYPES,
  POLICY_SCOPE_DEPARTMENT_MAX,
  type PolicySubject,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Prisma } from '../generated/prisma/client.js';
import {
  POLICY_SUBJECT_SELECT,
  PolicyScopeDto,
  scopesWhere,
  storedScope,
} from './policy-scope.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const PERSON = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const caller = { agencyId: AGENCY };

function db(found: { id: string } | null = { id: PERSON }) {
  const findFirst = vi.fn().mockResolvedValue(found);
  return {
    findFirst,
    client: { user: { findFirst } } as unknown as Pick<
      Prisma.TransactionClient,
      'user'
    >,
  };
}

const dto = (over: Partial<PolicyScopeDto>): PolicyScopeDto =>
  Object.assign(new PolicyScopeDto(), over);

async function rejects(promise: Promise<unknown>) {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error as Error,
  );
}

describe('storedScope (T-2149, D-2149)', () => {
  describe('AGENCY', () => {
    it('is the default and stores no value, no label and no person', async () => {
      const { client, findFirst } = db();
      await expect(storedScope(client, caller, dto({}))).resolves.toEqual({
        scopeKind: 'AGENCY',
        scopeValue: '',
        scopeLabel: null,
        scopeUserId: null,
      });
      await expect(
        storedScope(client, caller, dto({ scopeKind: 'AGENCY' })),
      ).resolves.toMatchObject({ scopeKind: 'AGENCY' });
      expect(findFirst).not.toHaveBeenCalled();
    });

    it.each([
      ['a department', { department: 'HR' }],
      ['an employee group', { employeeType: EMPLOYEE_TYPES[0] }],
      ['an employee', { userId: PERSON }],
    ])('refuses %s with a 400', async (_name, extra) => {
      const { client, findFirst } = db();
      const error = await rejects(
        storedScope(client, caller, dto({ scopeKind: 'AGENCY', ...extra })),
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toBe(
        'Rules for the whole agency name no department, group or employee.',
      );
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('accepts null fields, which is what a cleared form sends', async () => {
      const { client } = db();
      await expect(
        storedScope(
          client,
          caller,
          dto({
            scopeKind: 'AGENCY',
            department: null,
            employeeType: null,
            userId: null,
          }),
        ),
      ).resolves.toMatchObject({ scopeKind: 'AGENCY', scopeValue: '' });
    });
  });

  describe('DEPARTMENT', () => {
    it('stores the lowercase key as the value and the department as typed as the label', async () => {
      const { client } = db();
      await expect(
        storedScope(
          client,
          caller,
          dto({ scopeKind: 'DEPARTMENT', department: 'Human  Resources' }),
        ),
      ).resolves.toEqual({
        scopeKind: 'DEPARTMENT',
        scopeValue: 'human resources',
        scopeLabel: 'Human  Resources',
        scopeUserId: null,
      });
    });

    it.each([
      ['no department', {}],
      ['a department of only spaces', { department: '   ' }],
      [
        'an extra employee group',
        { department: 'HR', employeeType: EMPLOYEE_TYPES[0] },
      ],
      ['an extra employee', { department: 'HR', userId: PERSON }],
    ])('refuses %s with a 400', async (_name, extra) => {
      const { client } = db();
      const error = await rejects(
        storedScope(client, caller, dto({ scopeKind: 'DEPARTMENT', ...extra })),
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toBe('Enter the department only.');
    });
  });

  describe('EMPLOYEE_TYPE', () => {
    it('stores the group as the value, with no label', async () => {
      const { client } = db();
      await expect(
        storedScope(
          client,
          caller,
          dto({ scopeKind: 'EMPLOYEE_TYPE', employeeType: 'FULL_TIME' }),
        ),
      ).resolves.toEqual({
        scopeKind: 'EMPLOYEE_TYPE',
        scopeValue: 'FULL_TIME',
        scopeLabel: null,
        scopeUserId: null,
      });
    });

    it.each([
      ['no group', {}],
      ['a group of null', { employeeType: null }],
      [
        'an extra department',
        { employeeType: 'FULL_TIME' as const, department: 'HR' },
      ],
      [
        'an extra employee',
        { employeeType: 'FULL_TIME' as const, userId: PERSON },
      ],
    ])('refuses %s with a 400', async (_name, extra) => {
      const { client } = db();
      const error = await rejects(
        storedScope(
          client,
          caller,
          dto({ scopeKind: 'EMPLOYEE_TYPE', ...extra }),
        ),
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toBe('Choose the employee group only.');
    });
  });

  describe('EMPLOYEE', () => {
    it('looks the person up in the caller agency, active only, and stores their id twice', async () => {
      const { client, findFirst } = db({ id: PERSON });
      await expect(
        storedScope(
          client,
          caller,
          dto({ scopeKind: 'EMPLOYEE', userId: PERSON }),
        ),
      ).resolves.toEqual({
        scopeKind: 'EMPLOYEE',
        scopeValue: PERSON,
        scopeLabel: null,
        scopeUserId: PERSON,
      });
      expect(findFirst).toHaveBeenCalledWith({
        where: { id: PERSON, agencyId: AGENCY, archivedAt: null },
        select: { id: true },
      });
    });

    it('is a 404 for someone in another agency or archived (the lookup finds no row)', async () => {
      const { client } = db(null);
      const error = await rejects(
        storedScope(
          client,
          { agencyId: 'another-agency' },
          dto({ scopeKind: 'EMPLOYEE', userId: PERSON }),
        ),
      );
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error.message).toBe('This person was not found.');
    });

    it.each([
      ['no employee', {}],
      ['an extra department', { userId: PERSON, department: 'HR' }],
      [
        'an extra employee group',
        { userId: PERSON, employeeType: 'FULL_TIME' as const },
      ],
    ])('refuses %s with a 400 before any lookup', async (_name, extra) => {
      const { client, findFirst } = db();
      const error = await rejects(
        storedScope(client, caller, dto({ scopeKind: 'EMPLOYEE', ...extra })),
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toBe('Choose the employee only.');
      expect(findFirst).not.toHaveBeenCalled();
    });
  });
});

describe('PolicyScopeDto (T-2149)', () => {
  const check = async (body: Record<string, unknown>) =>
    validate(plainToInstance(PolicyScopeDto, body));
  const messageOf = (
    errors: Awaited<ReturnType<typeof check>>,
    property: string,
  ) =>
    Object.values(
      errors.find((e) => e.property === property)?.constraints ?? {},
    );

  it('accepts an empty body, and each kind with its own field', async () => {
    expect(await check({})).toEqual([]);
    expect(await check({ scopeKind: 'DEPARTMENT', department: 'HR' })).toEqual(
      [],
    );
    expect(
      await check({ scopeKind: 'EMPLOYEE_TYPE', employeeType: 'FULL_TIME' }),
    ).toEqual([]);
    expect(await check({ scopeKind: 'EMPLOYEE', userId: PERSON })).toEqual([]);
  });

  it.each(['GLOBAL', null, 5])(
    'refuses scopeKind %j with the choose sentence',
    async (value) => {
      expect(messageOf(await check({ scopeKind: value }), 'scopeKind')).toEqual(
        ['Choose who the rules apply to.'],
      );
    },
  );

  it('trims a department, and turns blank into null', async () => {
    expect(
      plainToInstance(PolicyScopeDto, { department: '  Human   Resources ' })
        .department,
    ).toBe('Human Resources');
    expect(
      plainToInstance(PolicyScopeDto, { department: '    ' }).department,
    ).toBeNull();
    expect(await check({ department: '    ' })).toEqual([]);
  });

  it('allows a department of exactly the limit and refuses one more', async () => {
    expect(
      await check({ department: 'a'.repeat(POLICY_SCOPE_DEPARTMENT_MAX) }),
    ).toEqual([]);
    expect(
      messageOf(
        await check({
          department: 'a'.repeat(POLICY_SCOPE_DEPARTMENT_MAX + 1),
        }),
        'department',
      ),
    ).toEqual([
      `Keep the department under ${POLICY_SCOPE_DEPARTMENT_MAX} characters.`,
    ]);
  });

  it('refuses a department that is not text', async () => {
    expect(messageOf(await check({ department: 7 }), 'department')).toContain(
      'Enter the department.',
    );
  });

  it('refuses an employee group outside the list but accepts null', async () => {
    expect(await check({ employeeType: null })).toEqual([]);
    expect(
      messageOf(await check({ employeeType: 'CONTRACTOR' }), 'employeeType'),
    ).toEqual(['Choose the employee group.']);
  });

  it('refuses an employee id that is not a v4 UUID but accepts null', async () => {
    expect(await check({ userId: null })).toEqual([]);
    expect(messageOf(await check({ userId: 'abc' }), 'userId')).toEqual([
      'Choose the employee.',
    ]);
    // a v1 UUID is not a v4
    expect(
      messageOf(
        await check({ userId: '6f1c2a4e-0b7d-1c1e-9a55-2d3f4b5c6d7e' }),
        'userId',
      ),
    ).toEqual(['Choose the employee.']);
  });
});

describe('scopesWhere (T-2149)', () => {
  const subject = (over: Partial<PolicySubject>): PolicySubject => ({
    id: 'u1',
    department: null,
    employeeType: 'FULL_TIME',
    ...over,
  });

  it('always includes the whole-agency rules', () => {
    expect(scopesWhere([subject({})])[0]).toEqual({ scopeKind: 'AGENCY' });
  });

  it('matches the employee ids, their groups and their department keys', () => {
    expect(
      scopesWhere([
        subject({ id: 'u1', department: 'Human Resources' }),
        subject({
          id: 'u2',
          department: 'Finance',
          employeeType: EMPLOYEE_TYPES[1],
        }),
      ]),
    ).toEqual([
      { scopeKind: 'AGENCY' },
      { scopeKind: 'EMPLOYEE', scopeValue: { in: ['u1', 'u2'] } },
      {
        scopeKind: 'EMPLOYEE_TYPE',
        scopeValue: { in: ['FULL_TIME', EMPLOYEE_TYPES[1]] },
      },
      {
        scopeKind: 'DEPARTMENT',
        scopeValue: { in: ['human resources', 'finance'] },
      },
    ]);
  });

  it('gives a person with no department no department value', () => {
    expect(scopesWhere([subject({ department: null })])[3]).toEqual({
      scopeKind: 'DEPARTMENT',
      scopeValue: { in: [] },
    });
    expect(scopesWhere([subject({ department: '' })])[3]).toEqual({
      scopeKind: 'DEPARTMENT',
      scopeValue: { in: [] },
    });
  });

  it('de-duplicates departments and groups after keying', () => {
    const where = scopesWhere([
      subject({ id: 'u1', department: 'HR' }),
      subject({ id: 'u2', department: ' hr ' }),
      subject({ id: 'u3', department: 'Hr' }),
    ]);
    expect(where[2]).toEqual({
      scopeKind: 'EMPLOYEE_TYPE',
      scopeValue: { in: ['FULL_TIME'] },
    });
    expect(where[3]).toEqual({
      scopeKind: 'DEPARTMENT',
      scopeValue: { in: ['hr'] },
    });
  });

  it('with no subjects keeps only the agency rule matchable', () => {
    expect(scopesWhere([])).toEqual([
      { scopeKind: 'AGENCY' },
      { scopeKind: 'EMPLOYEE', scopeValue: { in: [] } },
      { scopeKind: 'EMPLOYEE_TYPE', scopeValue: { in: [] } },
      { scopeKind: 'DEPARTMENT', scopeValue: { in: [] } },
    ]);
  });
});

describe('POLICY_SUBJECT_SELECT', () => {
  it('selects exactly what scopesWhere reads', () => {
    expect(POLICY_SUBJECT_SELECT).toEqual({
      id: true,
      department: true,
      employeeType: true,
    });
  });
});

describe('storedScope: unknown kind and blank departments (r2-04)', () => {
  it('refuses a kind it does not know with a 400 instead of returning nothing', async () => {
    const { client, findFirst } = db();
    const error = await rejects(
      storedScope(
        client,
        caller,
        dto({ scopeKind: 'REGION' as unknown as 'AGENCY' }),
      ),
    );
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.message).toBe('Choose who the rules apply to.');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('keeps the department typed with inner spaces squashed in the label key only', async () => {
    const { client } = db();
    await expect(
      storedScope(
        client,
        caller,
        dto({ scopeKind: 'DEPARTMENT', department: 'Sales  Team' }),
      ),
    ).resolves.toMatchObject({
      scopeValue: 'sales team',
      scopeLabel: 'Sales  Team',
      scopeUserId: null,
    });
  });

  it('drops blank and missing departments and keeps one key per department', () => {
    const subject = (department: string | null, id: string): PolicySubject => ({
      id,
      department,
      employeeType: 'FULL_TIME',
    });
    expect(
      scopesWhere([
        subject('Sales', 'u1'),
        subject(' sales ', 'u2'),
        subject(null, 'u3'),
        subject('', 'u4'),
        subject('   ', 'u5'),
      ])[3],
    ).toEqual({ scopeKind: 'DEPARTMENT', scopeValue: { in: ['sales'] } });
  });

  it('gives the employee and group rules empty lists when there are no subjects', () => {
    const where = scopesWhere([]);
    expect(where[1]).toEqual({ scopeKind: 'EMPLOYEE', scopeValue: { in: [] } });
    expect(where[2]).toEqual({
      scopeKind: 'EMPLOYEE_TYPE',
      scopeValue: { in: [] },
    });
  });
});

describe('PolicyScopeDto: scope kind (r2-04)', () => {
  const check = async (body: object) =>
    validate(plainToInstance(PolicyScopeDto, body));

  it('refuses a kind outside the list with the sentence', async () => {
    const errors = await check({ scopeKind: 'GLOBAL' });
    expect(errors).toHaveLength(1);
    expect(Object.values(errors[0]?.constraints ?? {})).toEqual([
      'Choose who the rules apply to.',
    ]);
  });

  it('accepts a body with no kind', async () => {
    expect(await check({})).toEqual([]);
  });
});
