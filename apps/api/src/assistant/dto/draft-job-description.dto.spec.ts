import { JOB_DESCRIPTION_INPUT_MAX } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DraftJobDescriptionDto } from './draft-job-description.dto.js';

async function problems(body: unknown): Promise<string[]> {
  const errors = await validate(plainToInstance(DraftJobDescriptionDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('DraftJobDescriptionDto', () => {
  it('accepts a title alone, and every field at its longest', async () => {
    expect(await problems({ title: 'Support executive' })).toEqual([]);
    expect(
      await problems({
        title: 'x'.repeat(JOB_DESCRIPTION_INPUT_MAX.title),
        skills: 'x'.repeat(JOB_DESCRIPTION_INPUT_MAX.skills),
        experience: 'x'.repeat(JOB_DESCRIPTION_INPUT_MAX.experience),
        notes: 'x'.repeat(JOB_DESCRIPTION_INPUT_MAX.notes),
      }),
    ).toEqual([]);
  });

  it('needs a title, spaces alone are not one', async () => {
    expect(await problems({})).toContain('Enter the job title.');
    expect(await problems({ title: '   ' })).toEqual(['Enter the job title.']);
  });

  it('trims, and turns empty optional text into null', () => {
    const dto = plainToInstance(DraftJobDescriptionDto, {
      title: '  Support  ',
      skills: '   ',
      experience: ' 2 years ',
    });
    expect(dto.title).toBe('Support');
    expect(dto.skills).toBeNull();
    expect(dto.experience).toBe('2 years');
  });

  it('refuses a value over its limit with a sentence', async () => {
    expect(
      await problems({
        title: 'x'.repeat(JOB_DESCRIPTION_INPUT_MAX.title + 1),
        skills: 'x'.repeat(JOB_DESCRIPTION_INPUT_MAX.skills + 1),
        experience: 'x'.repeat(JOB_DESCRIPTION_INPUT_MAX.experience + 1),
        notes: 'x'.repeat(JOB_DESCRIPTION_INPUT_MAX.notes + 1),
      }),
    ).toEqual([
      `The job title can be at most ${JOB_DESCRIPTION_INPUT_MAX.title} characters.`,
      `Skills can be at most ${JOB_DESCRIPTION_INPUT_MAX.skills} characters.`,
      `Experience can be at most ${JOB_DESCRIPTION_INPUT_MAX.experience} characters.`,
      `Client notes can be at most ${JOB_DESCRIPTION_INPUT_MAX.notes} characters.`,
    ]);
  });

  it('refuses a field it does not know: the writer reads no record, user or client', async () => {
    expect(
      await problems({ title: 'Support', clientId: 'x', userId: 'y' }),
    ).toEqual([
      'property clientId should not exist',
      'property userId should not exist',
    ]);
  });
});
