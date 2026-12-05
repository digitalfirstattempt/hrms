import { EMAIL_MESSAGE } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateEmployeeDto } from './create-employee.dto.js';
import { UpdateEmployeeDto } from './update-employee.dto.js';

/** The sentences for the email field (the other required fields are not under test here). */
async function emailProblems<T extends object>(
  cls: new () => T,
  body: Record<string, unknown>,
) {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, { whitelist: true });
  const error = errors.find((e) => e.property === 'email');
  return { dto, problems: Object.values(error?.constraints ?? {}) };
}

describe('CreateEmployeeDto email (T-2441a)', () => {
  it('stores the email trimmed and lower-case', async () => {
    const { dto, problems } = await emailProblems(CreateEmployeeDto, {
      email: ' Deepa@FirstAttempt.TEST ',
    });
    expect(problems).toEqual([]);
    expect((dto as CreateEmployeeDto).email).toBe('deepa@firstattempt.test');
  });

  it('refuses an address the shared rule refuses with its sentence', async () => {
    for (const email of ['dëepa@firstattempt.test', 'deepa@x', 'deepa']) {
      expect(
        (await emailProblems(CreateEmployeeDto, { email })).problems,
      ).toEqual([EMAIL_MESSAGE]);
    }
  });

  it('needs the email: missing or blank gets the email sentence', async () => {
    for (const email of [undefined, '  ']) {
      expect(
        (await emailProblems(CreateEmployeeDto, { email })).problems,
      ).toContain(EMAIL_MESSAGE);
    }
  });
});

describe('UpdateEmployeeDto email (T-2441a)', () => {
  it('passes without the email, so a stored older address is not re-checked', async () => {
    const dto = plainToInstance(UpdateEmployeeDto, {
      designation: 'Senior recruiter',
    });
    expect(await validate(dto, { whitelist: true })).toEqual([]);
  });

  it('checks a sent email and refuses null on the required column', async () => {
    expect(
      (await emailProblems(UpdateEmployeeDto, { email: 'dëepa@example.test' }))
        .problems,
    ).toEqual([EMAIL_MESSAGE]);
    expect(
      (await emailProblems(UpdateEmployeeDto, { email: null })).problems,
    ).toContain(EMAIL_MESSAGE);
  });
});
