import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListCandidatesQuery } from './list-candidates.query.js';

/** The query as the global pipe would turn it into, and its problems. */
async function parse(
  query: Record<string, unknown>,
): Promise<{ dto: ListCandidatesQuery; problems: string[] }> {
  const dto = plainToInstance(ListCandidatesQuery, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    problems: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('ListCandidatesQuery.notInterested (T-2358)', () => {
  it('reads "true" from the URL as on', async () => {
    const { dto, problems } = await parse({ notInterested: 'true' });
    expect(problems).toEqual([]);
    expect(dto.notInterested).toBe(true);
  });

  it('reads any other value as off', async () => {
    for (const value of ['false', '1', 'yes', '']) {
      const { dto, problems } = await parse({ notInterested: value });
      expect(problems).toEqual([]);
      expect(dto.notInterested).toBe(false);
    }
  });

  it('is off when left out', async () => {
    const { dto, problems } = await parse({});
    expect(problems).toEqual([]);
    expect(dto.notInterested).toBeUndefined();
  });
});

describe('ListCandidatesQuery.lastOutcome (T-2458)', () => {
  it('takes every contact outcome', async () => {
    for (const lastOutcome of [
      'INTERESTED',
      'CALL_BACK_LATER',
      'NO_RESPONSE',
      'NOT_INTERESTED',
      'DO_NOT_CONTACT',
      'NOT_CONNECTED',
      'CONTACTED',
    ]) {
      const { dto, problems } = await parse({ lastOutcome });
      expect(problems).toEqual([]);
      expect(dto.lastOutcome).toBe(lastOutcome);
    }
  });

  it('refuses an unknown outcome with one sentence', async () => {
    const { problems } = await parse({ lastOutcome: 'MAYBE' });
    expect(problems).toEqual(['Choose a valid last outcome.']);
  });

  it('is no filter when left out', async () => {
    const { dto, problems } = await parse({});
    expect(problems).toEqual([]);
    expect(dto.lastOutcome).toBeUndefined();
  });
});

describe('ListCandidatesQuery.education and sector (T-2467)', () => {
  it('trims the text', async () => {
    const { dto, problems } = await parse({
      education: '  B.Com ',
      sector: ' Banking',
    });
    expect(problems).toEqual([]);
    expect(dto.education).toBe('B.Com');
    expect(dto.sector).toBe('Banking');
  });

  it('reads an empty or blank value as no filter', async () => {
    const { dto, problems } = await parse({ education: '', sector: '   ' });
    expect(problems).toEqual([]);
    expect(dto.education).toBeNull();
    expect(dto.sector).toBeNull();
  });

  it('takes 80 characters and refuses 81 with one sentence each', async () => {
    expect((await parse({ education: 'a'.repeat(80) })).problems).toEqual([]);
    const { problems } = await parse({
      education: 'a'.repeat(81),
      sector: 'b'.repeat(81),
    });
    expect(problems).toEqual([
      'Qualification can be at most 80 characters.',
      'Industry can be at most 80 characters.',
    ]);
  });
});

describe('ListCandidatesQuery.inPipeline (T-2476)', () => {
  it.each([
    ['true', true],
    ['false', false],
    [true, true],
    [false, false],
  ])('reads %s as %s', async (value, expected) => {
    const { dto, problems } = await parse({ inPipeline: value });
    expect(problems).toEqual([]);
    expect(dto.inPipeline).toBe(expected);
  });

  it.each(['yes', '1', '', 'TRUE'])(
    'refuses %j with one sentence',
    async (value) => {
      const { problems } = await parse({ inPipeline: value });
      expect(problems).toEqual(['In pipeline must be true or false.']);
    },
  );

  it('is no filter when left out', async () => {
    const { dto, problems } = await parse({});
    expect(problems).toEqual([]);
    expect(dto.inPipeline).toBeUndefined();
  });
});
