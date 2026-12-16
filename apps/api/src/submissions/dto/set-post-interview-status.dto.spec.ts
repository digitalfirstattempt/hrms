import { POST_INTERVIEW_STATUSES } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SetPostInterviewStatusDto } from './set-post-interview-status.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(SetPostInterviewStatusDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    messages: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('SetPostInterviewStatusDto (T-2469)', () => {
  it.each([...POST_INTERVIEW_STATUSES])('takes %s', async (status) => {
    expect((await check({ status })).messages).toEqual([]);
  });

  it.each([undefined, null, '', 'INTERVIEW_SCHEDULED', 'selected', 3])(
    'refuses the status %j',
    async (status) => {
      expect((await check({ status })).messages).toEqual([
        'Choose a valid post-interview status.',
      ]);
    },
  );

  it('trims the note, clears a blank one to null, and caps it at 500 characters', async () => {
    expect(
      (await check({ status: 'HR_SELECT', note: '  ok  ' })).dto.note,
    ).toBe('ok');
    expect(
      (await check({ status: 'HR_SELECT', note: '   ' })).dto.note,
    ).toBeNull();
    expect(
      (await check({ status: 'HR_SELECT', note: 'a'.repeat(500) })).messages,
    ).toEqual([]);
    expect(
      (await check({ status: 'HR_SELECT', note: 'a'.repeat(501) })).messages,
    ).toEqual(['Keep the reason to 500 characters.']);
  });

  it('refuses an unknown field such as a stage', async () => {
    expect(
      (await check({ status: 'SELECTED', stage: 'SELECTED' })).messages,
    ).toEqual(['property stage should not exist']);
  });
});
