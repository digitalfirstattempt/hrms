import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { CandidatesService } from '../candidates/candidates.service.js';
import { EMAIL_TAKEN, PHONE_TAKEN } from '../candidates/candidates.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  CandidateImportService,
  IMPORT_NEEDS_CONSENT_SOURCE,
  IMPORT_ROW_FAILED,
} from './candidate-import.service.js';
import { ImportCandidatesDto } from './dto/import-candidates.dto.js';

const caller = {
  id: '00000000-0000-4000-8000-000000000001',
  role: 'BOSS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const REQUIREMENT_ID = '00000000-0000-4000-8000-0000000000aa';
const MAPPING = JSON.stringify({
  name: 'Name',
  phone: 'Phone',
  email: 'Email',
  consent: 'Consent',
});
const file = (text: string) => ({
  originalname: 'c.csv',
  size: text.length,
  buffer: Buffer.from(text),
});
const dto = (over: Partial<ImportCandidatesDto> = {}) =>
  Object.assign(new ImportCandidatesDto(), {
    mapping: MAPPING,
    consentSource: 'WRITTEN' as const,
    ...over,
  });

function setup(
  create?: (...args: unknown[]) => unknown,
  assertUnique?: (...args: unknown[]) => unknown,
  submit?: (...args: unknown[]) => unknown,
) {
  const events: unknown[] = [];
  const tx = {
    candidateConsentEvent: { create: (args: unknown) => events.push(args) },
  };
  const prisma = {
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    requirement: {
      findFirst: async () => ({
        id: REQUIREMENT_ID,
        status: 'OPEN',
        approvalStatus: 'APPROVED',
        client: { archivedAt: null },
      }),
    },
  } as unknown as PrismaService;
  const submissions = {
    create: vi.fn(async (...args: unknown[]) => submit?.(...args)),
  } as unknown as SubmissionsService;
  const created: unknown[] = [];
  const candidates = {
    create: vi.fn(async (owner: unknown, candidate: unknown) => {
      if (create) return create(owner, candidate);
      created.push([owner, candidate]);
      return { id: `id-${created.length}` };
    }),
    assertUnique: vi.fn(async (...args: unknown[]) => assertUnique?.(...args)),
  } as unknown as CandidatesService;
  return {
    service: new CandidateImportService(prisma, candidates, submissions),
    candidates,
    submissions,
    events,
    created,
  };
}

const csv = (...rows: string[]) =>
  ['Name,Phone,Email,Consent', ...rows].join('\n');

describe('CandidateImportService', () => {
  it('creates each row as the caller, owner never from the file, and records consent only for a yes', async () => {
    const { service, candidates, events } = setup();
    const result = await service.run(
      caller,
      file(csv('Deepa,9876543210,,yes', 'Asha,9876543211,,no')),
      dto(),
    );
    expect(result).toMatchObject({
      total: 2,
      imported: 2,
      valid: 2,
      consentRecorded: 1,
      rejected: [],
    });
    const create = vi.mocked(candidates.create).mock.calls;
    expect(create.every(([owner]) => owner === caller)).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      data: {
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'WRITTEN',
        recordedById: caller.id,
      },
    });
  });

  it('validateOnly writes nothing', async () => {
    const { service, candidates, events } = setup();
    const result = await service.run(
      caller,
      file(csv('Deepa,9876543210,,yes')),
      dto({ validateOnly: true }),
    );
    expect(result).toMatchObject({ validateOnly: true, imported: 0, valid: 1 });
    expect(candidates.create).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
  });

  it('blames a repeat on the row that is in, not on a row that was refused', async () => {
    const { service } = setup(undefined, (_agencyId, phone) => {
      if (phone === '9876543210') throw new ConflictException(PHONE_TAKEN);
    });
    const result = await service.run(
      caller,
      file(
        csv(
          'Deepa,9876543210,,',
          'Asha,9876543210,,',
          'Meera,9876543211,,',
          'Zoya,9876543211,,',
        ),
      ),
      dto({ validateOnly: true }),
    );
    expect(result.rejected.map((r) => [r.row, r.code, r.reason])).toEqual([
      [2, 'PHONE_TAKEN', PHONE_TAKEN],
      [3, 'PHONE_TAKEN', PHONE_TAKEN],
      [
        5,
        'DUPLICATE_IN_FILE',
        'This phone number is already on row 4 of this file.',
      ],
    ]);
  });

  it('reports a row whose email is taken, and a repeated email in the file', async () => {
    const { service } = setup((_o, c) => {
      if ((c as { email?: string }).email === 'taken@example.test')
        throw new ConflictException(EMAIL_TAKEN);
      return { id: 'x' };
    });
    const result = await service.run(
      caller,
      file(
        csv(
          'A,9876543210,taken@example.test,',
          'B,9876543211,new@example.test,',
          'C,9876543212,new@example.test,',
        ),
      ),
      dto(),
    );
    expect(result.rejected.map((r) => [r.row, r.code])).toEqual([
      [2, 'EMAIL_TAKEN'],
      [4, 'DUPLICATE_IN_FILE'],
    ]);
  });

  it('turns an unexpected error on one row into a rejected row and keeps going', async () => {
    let n = 0;
    const { service } = setup(() => {
      n += 1;
      if (n === 2) throw new Error('connection reset');
      return { id: `id-${n}` };
    });
    const result = await service.run(
      caller,
      file(csv('A,9876543210,,', 'B,9876543211,,', 'C,9876543212,,')),
      dto(),
    );
    expect(result).toMatchObject({ imported: 2, valid: 2 });
    expect(result.rejected).toEqual([
      expect.objectContaining({
        row: 3,
        code: 'FAILED',
        reason: IMPORT_ROW_FAILED,
      }),
    ]);
  });

  it('refuses bad mappings and a consent column with no source (400)', async () => {
    const { service } = setup();
    const run = (over: Partial<ImportCandidatesDto>) =>
      service.run(caller, file(csv('A,9876543210,,')), dto(over));
    await expect(run({ mapping: '{nope' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(run({ mapping: '{"name":"Name"}' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      run({ mapping: '{"name":"Nope","phone":"Phone"}' }),
    ).rejects.toThrow(/no column named/);
    await expect(run({ consentSource: undefined })).rejects.toThrow(
      IMPORT_NEEDS_CONSENT_SOURCE,
    );
    await expect(service.run(caller, undefined, dto())).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('ImportCandidatesDto validateOnly', () => {
  const check = async (value: unknown) => {
    const body = plainToInstance(ImportCandidatesDto, {
      mapping: '{}',
      validateOnly: value,
    });
    return { body, errors: await validate(body) };
  };

  it.each([
    ['true', true],
    ['TRUE', true],
    ['false', false],
    [' False ', false],
  ])('reads %j as %s', async (raw, parsed) => {
    const { body, errors } = await check(raw);
    expect(errors).toHaveLength(0);
    expect(body.validateOnly).toBe(parsed);
  });

  it.each(['1', 'yes', 'on', '', 'maybe'])(
    'refuses %j instead of running a real import',
    async (raw) => {
      expect((await check(raw)).errors).not.toHaveLength(0);
    },
  );

  it('allows it to be left out', async () => {
    const body = plainToInstance(ImportCandidatesDto, { mapping: '{}' });
    expect(await validate(body)).toHaveLength(0);
  });

  it('puts each added row forward for the requirement, as the caller, in the row transaction', async () => {
    const { service, submissions } = setup();
    const result = await service.run(
      caller,
      file(csv('Deepa,9876543210,,', 'Asha,9876543211,,')),
      dto({ requirementId: REQUIREMENT_ID }),
    );
    expect(result).toMatchObject({ imported: 2, submitted: 2, rejected: [] });
    const calls = vi.mocked(submissions.create).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toBe(caller);
    expect(calls[0][1]).toEqual({
      candidateId: 'id-1',
      requirementId: REQUIREMENT_ID,
    });
  });

  it('rejects a row the requirement refuses and counts it as not imported', async () => {
    const { service } = setup(undefined, undefined, () => {
      throw new HttpException('Answer the required questions first.', 400);
    });
    const result = await service.run(
      caller,
      file(csv('Deepa,9876543210,,')),
      dto({ requirementId: REQUIREMENT_ID }),
    );
    expect(result.rejected).toMatchObject([
      { code: 'NOT_SUBMITTED', reason: 'Answer the required questions first.' },
    ]);
    expect(result.submitted).toBe(0);
  });

  it('needs the vendor consent confirmation with a vendor', async () => {
    const { service, candidates } = setup();
    await expect(
      service.run(
        caller,
        file(csv('Deepa,9876543210,,')),
        dto({ vendorId: REQUIREMENT_ID }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(candidates.create).not.toHaveBeenCalled();
  });
});
