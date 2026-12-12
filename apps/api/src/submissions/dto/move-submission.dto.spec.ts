import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MoveSubmissionDto } from './move-submission.dto.js';

async function messagesOf(body: Record<string, unknown>) {
  const errors = await validate(plainToInstance(MoveSubmissionDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('MoveSubmissionDto customStageId (T-2456)', () => {
  it('takes a custom stage id, null or nothing', async () => {
    const id = '7a1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d01';
    expect(await messagesOf({ stage: 'SCREENING', customStageId: id })).toEqual(
      [],
    );
    expect(
      await messagesOf({ stage: 'SCREENING', customStageId: null }),
    ).toEqual([]);
    expect(await messagesOf({ stage: 'SCREENING' })).toEqual([]);
  });

  it.each(['none', 'x', 5])('refuses %j', async (customStageId) => {
    expect(await messagesOf({ stage: 'SCREENING', customStageId })).toEqual([
      'Choose a valid custom stage.',
    ]);
  });
});
