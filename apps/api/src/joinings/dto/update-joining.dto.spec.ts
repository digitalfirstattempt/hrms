import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EMPLOYEE_CODE_MAX, UpdateJoiningDto } from './update-joining.dto.js';

/** The body after the global pipe's transform, and the sentences it would answer with. */
async function check(
  body: object,
): Promise<{ dto: UpdateJoiningDto; problems: string[] }> {
  const dto = plainToInstance(UpdateJoiningDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    problems: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

const base = { joiningDate: '2026-11-02' };

describe('UpdateJoiningDto.employeeCode (T-2361)', () => {
  it('trims the EMP ID', async () => {
    const { dto, problems } = await check({
      ...base,
      employeeCode: '  EMP-0042 ',
    });
    expect(problems).toEqual([]);
    expect(dto.employeeCode).toBe('EMP-0042');
  });

  it('turns a blank EMP ID into null, which clears it', async () => {
    const { dto, problems } = await check({ ...base, employeeCode: '   ' });
    expect(problems).toEqual([]);
    expect(dto.employeeCode).toBeNull();
  });

  it('accepts null and leaving it out', async () => {
    expect((await check({ ...base, employeeCode: null })).problems).toEqual([]);
    const { dto, problems } = await check(base);
    expect(problems).toEqual([]);
    expect(dto.employeeCode).toBeUndefined();
  });

  it('accepts exactly 50 characters and refuses 51', async () => {
    expect(EMPLOYEE_CODE_MAX).toBe(50);
    expect(
      (await check({ ...base, employeeCode: 'E'.repeat(50) })).problems,
    ).toEqual([]);
    expect(
      (await check({ ...base, employeeCode: 'E'.repeat(51) })).problems,
    ).toEqual(['Keep the EMP ID to 50 characters.']);
  });

  it('refuses a number', async () => {
    const { problems } = await check({ ...base, employeeCode: 42 });
    expect(problems.length).toBeGreaterThan(0);
  });
});
