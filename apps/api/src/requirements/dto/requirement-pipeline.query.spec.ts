import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RequirementPipelineQuery } from './requirement-pipeline.query.js';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(RequirementPipelineQuery, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    errors,
    messages: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('RequirementPipelineQuery (T-794, T-2493)', () => {
  it('takes neither a stage nor an outcome by default', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.stage).toBeUndefined();
    expect(dto.outcome).toBeUndefined();
    expect(dto.page).toBe(1);
  });

  it.each(['aligned', 'selected', 'rejected', 'joined'])(
    'accepts outcome %s, with a stage and a page',
    async (outcome) => {
      const { dto, errors } = await check({
        outcome,
        stage: 'SCREENING',
        page: '2',
      });
      expect(errors).toEqual([]);
      expect(dto.outcome).toBe(outcome);
      expect(dto.stage).toBe('SCREENING');
      expect(dto.page).toBe(2);
    },
  );

  it.each(['hired', 'JOINED', '', 'aligned,joined'])(
    'refuses outcome %j with one sentence (a 400 through the validation pipe)',
    async (outcome) => {
      const { messages } = await check({ outcome });
      expect(messages).toEqual(['Choose a valid outcome.']);
    },
  );

  it('refuses a stage outside the list', async () => {
    const { messages } = await check({ stage: 'NOPE' });
    expect(messages).toEqual(['Choose a valid stage.']);
  });
});
