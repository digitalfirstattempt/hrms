import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListSubmissionsQuery } from './list-submissions.query.js';

async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ListSubmissionsQuery, query);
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

describe('ListSubmissionsQuery origin (T-2339, T-2359)', () => {
  it('leaves the origin out by default', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.origin).toBeUndefined();
    expect(dto.page).toBe(1);
  });

  it.each(['VENDOR', 'STAFF'])('accepts origin %s', async (origin) => {
    const { dto, errors } = await check({ origin, page: '2', pageSize: '5' });
    expect(errors).toEqual([]);
    expect(dto.origin).toBe(origin);
    expect(dto.page).toBe(2);
    expect(dto.pageSize).toBe(5);
  });

  it.each(['vendor', 'PARTNER', '', 'VENDOR,STAFF'])(
    'refuses origin %j with one sentence',
    async (origin) => {
      const { messages } = await check({ origin });
      expect(messages).toEqual(['Choose a valid source.']);
    },
  );

  it('refuses a stage or status outside the lists', async () => {
    const { messages } = await check({ stage: 'NOPE', status: 'NOPE' });
    expect(messages).toEqual([
      'Choose a valid stage.',
      'Choose a valid status.',
    ]);
  });
});

describe('ListSubmissionsQuery customStageId (T-2456)', () => {
  it('accepts a custom stage id', async () => {
    const id = '7a1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d01';
    const { dto, errors } = await check({ customStageId: id });
    expect(errors).toEqual([]);
    expect(dto.customStageId).toBe(id);
  });

  it('accepts none for the base column', async () => {
    const { errors } = await check({ customStageId: 'none' });
    expect(errors).toEqual([]);
  });

  it('leaves it out by default', async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.customStageId).toBeUndefined();
  });

  it.each(['NONE', 'base', '', 'x'])('refuses %j', async (customStageId) => {
    const { messages } = await check({ customStageId });
    expect(messages).toEqual(['Choose a valid custom stage.']);
  });
});

describe('ListSubmissionsQuery client and requirement (T-2465)', () => {
  const ID = '1d2c3b4a-5f6e-4d7c-9b8a-6f5e4d3c2b1a';

  it('accepts a uuid for each', async () => {
    const { dto, errors } = await check({ clientId: ID, requirementId: ID });
    expect(errors).toEqual([]);
    expect(dto.clientId).toBe(ID);
    expect(dto.requirementId).toBe(ID);
  });

  it('leaves both out by default', async () => {
    const { dto } = await check({});
    expect(dto.clientId).toBeUndefined();
    expect(dto.requirementId).toBeUndefined();
  });

  it.each(['nope', '', '123'])(
    'refuses %j with one sentence each',
    async (v) => {
      const { messages } = await check({ clientId: v, requirementId: v });
      expect(messages).toEqual([
        'Choose a valid client.',
        'Choose a valid requirement.',
      ]);
    },
  );
});

describe('ListSubmissionsQuery callStatus (T-2474)', () => {
  it('leaves the call status out by default', async () => {
    const { dto, errors } = await check({ origin: 'VENDOR' });
    expect(errors).toEqual([]);
    expect(dto.callStatus).toBeUndefined();
  });

  it.each([
    'NOT_CONNECTED',
    'CONTACTED',
    'INTERESTED',
    'NOT_INTERESTED',
    'none',
  ])('accepts callStatus %s', async (callStatus) => {
    const { dto, errors } = await check({ origin: 'VENDOR', callStatus });
    expect(errors).toEqual([]);
    expect(dto.callStatus).toBe(callStatus);
  });

  it.each(['WRONG_NUMBER', 'NONE', '', 'contacted'])(
    'refuses callStatus %j with one sentence',
    async (callStatus) => {
      const { messages } = await check({ callStatus });
      expect(messages).toEqual(['Choose a call status to filter by.']);
    },
  );
});

describe('ListSubmissionsQuery outcome (T-2493)', () => {
  const REQ = '7a1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d01';

  it('leaves the outcome out by default', async () => {
    const { dto, errors } = await check({ requirementId: REQ });
    expect(errors).toEqual([]);
    expect(dto.outcome).toBeUndefined();
  });

  it.each(['aligned', 'selected', 'rejected', 'joined'])(
    'accepts outcome %s with a requirement',
    async (outcome) => {
      const { dto, errors } = await check({ requirementId: REQ, outcome });
      expect(errors).toEqual([]);
      expect(dto.outcome).toBe(outcome);
      expect(dto.requirementId).toBe(REQ);
    },
  );

  it.each(['hired', 'SELECTED', 'Aligned', '', 'selected,joined'])(
    'refuses outcome %j with one sentence (a 400 through the validation pipe)',
    async (outcome) => {
      const { messages } = await check({ outcome });
      expect(messages).toEqual(['Choose a valid outcome.']);
    },
  );
});

describe('ListSubmissionsQuery pipeline (T-2508)', () => {
  it('reads a boolean, is left out by default and refuses anything else', async () => {
    expect((await check({ pipeline: 'true' })).dto.pipeline).toBe(true);
    expect((await check({ pipeline: 'false' })).dto.pipeline).toBe(false);
    expect((await check({})).dto.pipeline).toBeUndefined();
    expect((await check({ pipeline: 'yes' })).messages).toEqual([
      'pipeline must be true or false.',
    ]);
  });
});
