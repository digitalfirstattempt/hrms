import {
  APPLICATION_CALL_STATUSES,
  JOB_APPLICATION_CALL_NOTE_MAX,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SetPartnerCallStatusDto } from './set-partner-call-status.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(SetPartnerCallStatusDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    messages: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('SetPartnerCallStatusDto (T-2474)', () => {
  it.each([...APPLICATION_CALL_STATUSES])('takes %s', async (status) => {
    expect((await check({ status })).messages).toEqual([]);
  });

  it.each([undefined, null, '', 'WRONG_NUMBER', 'BUSY', 'contacted', 3])(
    'refuses the status %j (only the four call statuses)',
    async (status) => {
      expect((await check({ status })).messages).toEqual([
        'Choose a call status.',
      ]);
    },
  );

  it('trims the note, clears a blank one to null, and caps it', async () => {
    expect(
      (await check({ status: 'CONTACTED', note: '  rang back  ' })).dto.note,
    ).toBe('rang back');
    expect(
      (await check({ status: 'CONTACTED', note: '   ' })).dto.note,
    ).toBeNull();
    expect((await check({ status: 'CONTACTED', note: null })).messages).toEqual(
      [],
    );
    expect(
      (
        await check({
          status: 'CONTACTED',
          note: 'a'.repeat(JOB_APPLICATION_CALL_NOTE_MAX),
        })
      ).messages,
    ).toEqual([]);
    expect(
      (
        await check({
          status: 'CONTACTED',
          note: 'a'.repeat(JOB_APPLICATION_CALL_NOTE_MAX + 1),
        })
      ).messages,
    ).toEqual([
      `Keep the note under ${JOB_APPLICATION_CALL_NOTE_MAX} characters.`,
    ]);
  });

  it('refuses a note that is not text', async () => {
    expect((await check({ status: 'CONTACTED', note: 5 })).messages).toContain(
      'note must be a string',
    );
  });

  it('refuses an unknown field such as who picked it', async () => {
    expect(
      (await check({ status: 'INTERESTED', pickedById: 'x' })).messages,
    ).toEqual(['property pickedById should not exist']);
  });
});
