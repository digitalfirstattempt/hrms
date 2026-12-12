import { CANDIDATE_IMPORT_SAMPLE_ROWS } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { CandidatesService } from '../candidates/candidates.service.js';
import {
  EMAIL_TAKEN,
  PHONE_TAKEN,
  fieldsFor,
} from '../candidates/candidates.service.js';
import { requirementScope, vendorScope } from '../common/data-scope.js';
import {
  CLIENT_ARCHIVED,
  NOT_APPROVED,
  NOT_OPEN,
  NO_REQUIREMENT,
} from '../submissions/submissions.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  CandidateImportService,
  IMPORT_NEEDS_CONSENT_SOURCE,
  IMPORT_NEEDS_REQUIRED,
  IMPORT_NEEDS_VENDOR_CONSENT,
  IMPORT_NO_FILE,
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

describe('CandidateImportService rules', () => {
  const FIELD_ID = '00000000-0000-4000-8000-0000000000f1';
  const NUMBER_ID = '00000000-0000-4000-8000-0000000000f2';
  const VENDOR_ID = '00000000-0000-4000-8000-0000000000b1';
  const DEFS = [
    { id: FIELD_ID, label: 'Notes', type: 'TEXT', options: [] },
    { id: NUMBER_ID, label: 'Score', type: 'NUMBER', options: [] },
  ];

  function build(
    over: {
      requirement?: unknown;
      vendor?: unknown;
      create?: (...args: unknown[]) => unknown;
      assertUnique?: (...args: unknown[]) => unknown;
      submit?: (...args: unknown[]) => unknown;
    } = {},
  ) {
    const consentCreate = vi.fn().mockResolvedValue({});
    const tx = { candidateConsentEvent: { create: consentCreate } };
    const requirementFindFirst = vi.fn().mockResolvedValue(
      'requirement' in over
        ? over.requirement
        : {
            id: REQUIREMENT_ID,
            status: 'OPEN',
            approvalStatus: 'APPROVED',
            client: { archivedAt: null },
          },
    );
    const customFieldFindMany = vi.fn().mockResolvedValue(DEFS);
    const vendorFindFirst = vi
      .fn()
      .mockResolvedValue('vendor' in over ? over.vendor : null);
    const transaction = vi.fn((fn: (t: typeof tx) => unknown) => fn(tx));
    const prisma = {
      $transaction: transaction,
      requirement: { findFirst: requirementFindFirst },
      customField: { findMany: customFieldFindMany },
      vendor: { findFirst: vendorFindFirst },
    } as unknown as PrismaService;
    let n = 0;
    const candidateCreate = vi.fn(async (...args: unknown[]) => {
      if (over.create) return over.create(...args);
      n += 1;
      return { id: `id-${n}` };
    });
    const assertUnique = vi.fn(async (...args: unknown[]) =>
      over.assertUnique?.(...args),
    );
    const submit = vi.fn(async (...args: unknown[]) => over.submit?.(...args));
    const service = new CandidateImportService(
      prisma,
      {
        create: candidateCreate,
        assertUnique,
      } as unknown as CandidatesService,
      { create: submit } as unknown as SubmissionsService,
    );
    return {
      service,
      consentCreate,
      requirementFindFirst,
      customFieldFindMany,
      vendorFindFirst,
      transaction,
      candidateCreate,
      assertUnique,
      submit,
    };
  }

  describe('files and mappings', () => {
    it('refuses a missing file with the no-file sentence before any database call', async () => {
      const ctx = build();
      await expect(ctx.service.run(caller, undefined, dto())).rejects.toThrow(
        IMPORT_NO_FILE,
      );
      expect(() => ctx.service.preview(undefined)).toThrow(IMPORT_NO_FILE);
      expect(ctx.transaction).not.toHaveBeenCalled();
      expect(ctx.requirementFindFirst).not.toHaveBeenCalled();
    });

    it('turns an unreadable file into a 400 with the file sentence', async () => {
      const ctx = build();
      await expect(
        ctx.service.run(caller, file('Name,Phone\n'), dto()),
      ).rejects.toThrow(
        new BadRequestException(
          'This file has no candidates. Add a header row and at least one candidate below it.',
        ),
      );
    });

    it('rethrows an error that is not a file error unchanged', async () => {
      const ctx = build();
      const broken = {
        originalname: 'c.csv',
        size: 1,
        buffer: null as unknown as Buffer,
      };
      await expect(
        ctx.service.run(caller, broken, dto()),
      ).rejects.toBeInstanceOf(TypeError);
    });

    it('refuses a mapping without the name or the phone', async () => {
      const ctx = build();
      await expect(
        ctx.service.run(
          caller,
          file(csv('A,9876543210,,')),
          dto({ mapping: '{"phone":"Phone"}' }),
        ),
      ).rejects.toThrow(IMPORT_NEEDS_REQUIRED);
      await expect(
        ctx.service.run(
          caller,
          file(csv('A,9876543210,,')),
          dto({ mapping: '{"name":"Name"}' }),
        ),
      ).rejects.toThrow(IMPORT_NEEDS_REQUIRED);
      expect(ctx.candidateCreate).not.toHaveBeenCalled();
    });

    it('previews at most the sample rows, padded to the header length, with the full row count', () => {
      const ctx = build();
      const rows = Array.from({ length: 25 }, (_, i) => `Deepa ${i}`);
      const preview = ctx.service.preview(
        file(['Name,Phone,Email', ...rows].join('\n')),
      );
      expect(preview.format).toBe('CSV');
      expect(preview.headers).toEqual(['Name', 'Phone', 'Email']);
      expect(preview.sample).toHaveLength(CANDIDATE_IMPORT_SAMPLE_ROWS);
      expect(preview.sample[0]).toEqual(['Deepa 0', '', '']);
      expect(preview.rowCount).toBe(25);
      expect(ctx.transaction).not.toHaveBeenCalled();
    });

    it('gives each run a fresh runId and counts rejected rows in the total', async () => {
      const ctx = build();
      const input = file(csv('A,9876543210,,', 'B,not-a-phone,,'));
      const first = await ctx.service.run(caller, input, dto());
      const second = await ctx.service.run(caller, input, dto());
      expect(first.runId).toMatch(/^[0-9a-f-]{36}$/);
      expect(first.runId).not.toBe(second.runId);
      expect(first).toMatchObject({ total: 2, imported: 1, valid: 1 });
      expect(first.rejected).toHaveLength(1);
      expect(first.rejected[0]).toMatchObject({
        row: 3,
        code: 'INVALID_PHONE',
      });
    });
  });

  describe('custom fields', () => {
    const mapping = (custom: Record<string, string>) =>
      dto({ customMapping: JSON.stringify(custom) });

    it('loads the custom field definitions scoped by agency and role only when a custom mapping is sent', async () => {
      const ctx = build();
      await ctx.service.run(caller, file(csv('A,9876543210,,')), dto());
      expect(ctx.customFieldFindMany).not.toHaveBeenCalled();
      const input = file('Name,Phone,Email,Consent,Notes\nA,9876543210,,,hi');
      await ctx.service.run(caller, input, mapping({ [FIELD_ID]: 'Notes' }));
      expect(ctx.customFieldFindMany).toHaveBeenCalledWith({
        where: fieldsFor(caller.agencyId, caller.role),
        select: { id: true, label: true, type: true, options: true },
      });
      expect(fieldsFor(caller.agencyId, 'RECRUITER')).toMatchObject({
        agencyId: caller.agencyId,
        archivedAt: null,
        NOT: { hiddenFromRoles: { has: 'RECRUITER' } },
      });
    });

    it('sets customFields on the candidate for a value and leaves the key out for an empty cell', async () => {
      const ctx = build();
      const input = file(
        'Name,Phone,Email,Consent,Notes\nA,9876543210,,,hello\nB,9876543211,,,',
      );
      await ctx.service.run(caller, input, mapping({ [FIELD_ID]: 'Notes' }));
      const [first, second] = ctx.candidateCreate.mock.calls.map(
        (call) => call[1] as Record<string, unknown>,
      );
      expect(first.customFields).toEqual({ [FIELD_ID]: 'hello' });
      expect(second.customFields).toBeUndefined();
    });

    it('rejects a row whose custom value fails with INVALID and writes nothing for it', async () => {
      const ctx = build();
      const input = file(
        'Name,Phone,Email,Consent,Score\nA,9876543210,,,abc\nB,9876543211,,,7',
      );
      const result = await ctx.service.run(
        caller,
        input,
        mapping({ [NUMBER_ID]: 'Score' }),
      );
      expect(result.rejected).toHaveLength(1);
      expect(result.rejected[0]).toMatchObject({ row: 2, code: 'INVALID' });
      expect(result.imported).toBe(1);
      expect(ctx.candidateCreate).toHaveBeenCalledTimes(1);
    });

    it('refuses a column chosen for both a standard and a custom field', async () => {
      const ctx = build();
      await expect(
        ctx.service.run(
          caller,
          file('Name,Phone,Email,Consent,Notes\nA,9876543210,,,x'),
          mapping({ [FIELD_ID]: 'Name' }),
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'The column "Name" is chosen for more than one field.',
        ),
      );
      expect(ctx.candidateCreate).not.toHaveBeenCalled();
    });

    it('refuses one column chosen for two custom fields and an unknown custom field id', async () => {
      const ctx = build();
      const input = file('Name,Phone,Email,Consent,Notes\nA,9876543210,,,x');
      await expect(
        ctx.service.run(
          caller,
          input,
          mapping({ [FIELD_ID]: 'Notes', [NUMBER_ID]: 'Notes' }),
        ),
      ).rejects.toThrow(/chosen for more than one field/);
      await expect(
        ctx.service.run(caller, input, mapping({ 'not-a-field': 'Notes' })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('requirement', () => {
    const run = (ctx: ReturnType<typeof build>) =>
      ctx.service.run(
        caller,
        file(csv('A,9876543210,,')),
        dto({ requirementId: REQUIREMENT_ID }),
      );

    it('looks the requirement up with the caller scope and the archive filter', async () => {
      const ctx = build();
      await run(ctx);
      expect(ctx.requirementFindFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: REQUIREMENT_ID },
            requirementScope(caller),
            { archivedAt: null },
          ],
        },
        select: {
          id: true,
          status: true,
          approvalStatus: true,
          client: { select: { archivedAt: true } },
        },
      });
    });

    it('is a 400 NO_REQUIREMENT when it is missing, in another agency, archived or out of scope', async () => {
      const ctx = build({ requirement: null });
      await expect(run(ctx)).rejects.toThrow(
        new BadRequestException(NO_REQUIREMENT),
      );
      expect(ctx.candidateCreate).not.toHaveBeenCalled();
    });

    it('is a 400 CLIENT_ARCHIVED when its client is archived', async () => {
      const ctx = build({
        requirement: {
          id: REQUIREMENT_ID,
          status: 'OPEN',
          approvalStatus: 'APPROVED',
          client: { archivedAt: new Date() },
        },
      });
      await expect(run(ctx)).rejects.toThrow(
        new BadRequestException(CLIENT_ARCHIVED),
      );
    });

    it('is a 400 NOT_OPEN when it is not open, and NOT_APPROVED when it is open but not approved', async () => {
      const closed = build({
        requirement: {
          id: REQUIREMENT_ID,
          status: 'CLOSED',
          approvalStatus: 'APPROVED',
          client: { archivedAt: null },
        },
      });
      await expect(run(closed)).rejects.toThrow(
        new BadRequestException(NOT_OPEN),
      );
      const pending = build({
        requirement: {
          id: REQUIREMENT_ID,
          status: 'OPEN',
          approvalStatus: 'PENDING',
          client: { archivedAt: null },
        },
      });
      await expect(run(pending)).rejects.toThrow(
        new BadRequestException(NOT_APPROVED),
      );
      expect(closed.candidateCreate).not.toHaveBeenCalled();
      expect(pending.candidateCreate).not.toHaveBeenCalled();
    });

    it('skips the requirement lookup when none is sent', async () => {
      const ctx = build();
      await ctx.service.run(caller, file(csv('A,9876543210,,')), dto());
      expect(ctx.requirementFindFirst).not.toHaveBeenCalled();
      expect(ctx.submit).not.toHaveBeenCalled();
    });

    it('submits each saved candidate inside the row transaction with the import note', async () => {
      const ctx = build();
      await run(ctx);
      expect(ctx.submit).toHaveBeenCalledWith(
        caller,
        { candidateId: 'id-1', requirementId: REQUIREMENT_ID },
        expect.objectContaining({ candidateConsentEvent: expect.anything() }),
        'Added by bulk import.',
        false,
        true,
      );
    });

    it('reports a refused submission as NOT_SUBMITTED with the requirement message and counts nothing', async () => {
      const ctx = build({
        submit: () => {
          throw new BadRequestException('This job is full.');
        },
      });
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,yes')),
        dto({ requirementId: REQUIREMENT_ID }),
      );
      expect(result.rejected).toMatchObject([
        { row: 2, code: 'NOT_SUBMITTED', reason: 'This job is full.' },
      ]);
      expect(result).toMatchObject({
        imported: 0,
        submitted: 0,
        consentRecorded: 0,
        valid: 0,
      });
    });

    it('reports a non-HTTP error at the submission step as FAILED', async () => {
      const ctx = build({
        submit: () => {
          throw new Error('connection reset');
        },
      });
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,')),
        dto({ requirementId: REQUIREMENT_ID }),
      );
      expect(result.rejected).toMatchObject([
        { code: 'FAILED', reason: IMPORT_ROW_FAILED },
      ]);
    });
  });

  describe('vendor', () => {
    const body = (over: Partial<ImportCandidatesDto> = {}) =>
      dto({ vendorId: VENDOR_ID, vendorConsent: true, ...over });

    it('refuses a vendor without the consent confirmation before any vendor lookup', async () => {
      const ctx = build();
      await expect(
        ctx.service.run(
          caller,
          file(csv('A,9876543210,,')),
          dto({ vendorId: VENDOR_ID, vendorConsent: false }),
        ),
      ).rejects.toThrow(IMPORT_NEEDS_VENDOR_CONSENT);
      expect(ctx.vendorFindFirst).not.toHaveBeenCalled();
      expect(ctx.candidateCreate).not.toHaveBeenCalled();
    });

    it('ignores the consent flag with no vendor and writes no vendor fields', async () => {
      const ctx = build();
      await ctx.service.run(
        caller,
        file(csv('A,9876543210,,')),
        dto({ vendorConsent: true }),
      );
      expect(ctx.vendorFindFirst).not.toHaveBeenCalled();
      expect(ctx.candidateCreate.mock.calls[0][3]).toBeUndefined();
    });

    it('looks the vendor up in the caller scope for a live vendor and stamps its fields on each candidate', async () => {
      const ctx = build({ vendor: { id: VENDOR_ID, recruiterId: 'rec-1' } });
      const before = Date.now();
      await ctx.service.run(
        caller,
        file(csv('A,9876543210,,', 'B,9876543211,,')),
        body(),
      );
      expect(ctx.vendorFindFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: VENDOR_ID }, vendorScope(caller), { archivedAt: null }],
        },
        select: { id: true, recruiterId: true },
      });
      for (const call of ctx.candidateCreate.mock.calls) {
        expect(call[3]).toEqual({
          vendorId: VENDOR_ID,
          vendorConsentAt: expect.any(Date),
          submittedByVendorUserId: null,
          vendorRecruiterId: 'rec-1',
        });
        expect(
          (call[3] as { vendorConsentAt: Date }).vendorConsentAt.getTime(),
        ).toBeGreaterThanOrEqual(before);
      }
    });

    it('stores a vendor with no recruiter as null', async () => {
      const ctx = build({ vendor: { id: VENDOR_ID, recruiterId: null } });
      await ctx.service.run(caller, file(csv('A,9876543210,,')), body());
      expect(ctx.candidateCreate.mock.calls[0][3]).toMatchObject({
        vendorRecruiterId: null,
      });
    });

    it('stops with a 404 before any row when the vendor is out of scope', async () => {
      const ctx = build({ vendor: null });
      await expect(
        ctx.service.run(caller, file(csv('A,9876543210,,')), body()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(ctx.candidateCreate).not.toHaveBeenCalled();
    });
  });

  describe('rows', () => {
    it('writes one granted consent event for a yes, by the caller, with the saved candidate id', async () => {
      const ctx = build();
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,Yes', 'B,9876543211,,no', 'C,9876543212,,')),
        dto({ consentSource: 'VERBAL' as never }),
      );
      expect(ctx.consentCreate).toHaveBeenCalledTimes(1);
      expect(ctx.consentCreate).toHaveBeenCalledWith({
        data: {
          candidateId: 'id-1',
          purpose: 'PROCESSING',
          status: 'GRANTED',
          source: 'VERBAL',
          note: 'Recorded by bulk import.',
          recordedById: caller.id,
        },
      });
      expect(result.consentRecorded).toBe(1);
    });

    it('rejects a repeated email and phone in the file naming the first row, and lets blank emails repeat', async () => {
      const ctx = build();
      const result = await ctx.service.run(
        caller,
        file(
          csv(
            'A,9876543210,same@example.test,',
            'B,9876543211,same@example.test,',
            'C,9876543210,other@example.test,',
            'D,9876543212,,',
            'E,9876543213,,',
          ),
        ),
        dto(),
      );
      expect(result.rejected.map((r) => [r.row, r.code, r.reason])).toEqual([
        [
          3,
          'DUPLICATE_IN_FILE',
          'This email is already on row 2 of this file.',
        ],
        [
          4,
          'DUPLICATE_IN_FILE',
          'This phone number is already on row 2 of this file.',
        ],
      ]);
      expect(result.imported).toBe(3);
    });

    it('calls the unique check with the agency, phone and email in a validate-only run and never writes', async () => {
      const ctx = build();
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,a@example.test,')),
        dto({ validateOnly: true, requirementId: REQUIREMENT_ID }),
      );
      expect(ctx.assertUnique).toHaveBeenCalledWith(
        caller.agencyId,
        '9876543210',
        'a@example.test',
      );
      expect(ctx.requirementFindFirst).toHaveBeenCalledTimes(1);
      expect(ctx.candidateCreate).not.toHaveBeenCalled();
      expect(ctx.submit).not.toHaveBeenCalled();
      expect(ctx.transaction).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        validateOnly: true,
        valid: 1,
        imported: 0,
        submitted: 0,
      });
    });

    it('reports a phone taken in the database in a validate-only run', async () => {
      const ctx = build({
        assertUnique: () => {
          throw new ConflictException(PHONE_TAKEN);
        },
      });
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,')),
        dto({ validateOnly: true }),
      );
      expect(result.rejected).toMatchObject([
        { row: 2, code: 'PHONE_TAKEN', reason: PHONE_TAKEN },
      ]);
      expect(result.valid).toBe(0);
    });

    it('logs only the error name for an unexpected row error and keeps going', async () => {
      let n = 0;
      const ctx = build({
        create: () => {
          n += 1;
          if (n === 1) throw new TypeError('secret detail 9876543210');
          return { id: 'ok' };
        },
      });
      const logged: string[] = [];
      vi.spyOn(Logger.prototype, 'error').mockImplementation((message) => {
        logged.push(String(message));
      });
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,', 'B,9876543211,,')),
        dto(),
      );
      vi.restoreAllMocks();
      expect(result).toMatchObject({ imported: 1, valid: 1 });
      expect(result.rejected).toMatchObject([{ row: 2, code: 'FAILED' }]);
      expect(logged).toEqual(['Import row 2 failed: TypeError']);
    });
  });

  describe('r2-13 gaps', () => {
    it('a file with only a header row is refused with a 400 before any write', async () => {
      const ctx = build();
      await expect(
        ctx.service.run(caller, file('Name,Phone,Email,Consent'), dto()),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(ctx.transaction).not.toHaveBeenCalled();
      expect(ctx.candidateCreate).not.toHaveBeenCalled();
    });

    it('validateOnly with a requirement checks the requirement scope but submits nothing', async () => {
      const ctx = build();
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,yes')),
        dto({ validateOnly: true, requirementId: REQUIREMENT_ID }),
      );
      expect(ctx.requirementFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: REQUIREMENT_ID },
              requirementScope(caller),
              { archivedAt: null },
            ],
          },
        }),
      );
      expect(ctx.submit).not.toHaveBeenCalled();
      expect(ctx.transaction).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        valid: 1,
        imported: 0,
        submitted: 0,
        consentRecorded: 0,
      });
    });

    it('a consent column with a no writes no consent event and does not count it', async () => {
      const ctx = build();
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,no')),
        dto({ consentSource: 'WRITTEN' }),
      );
      expect(ctx.consentCreate).not.toHaveBeenCalled();
      expect(result).toMatchObject({ imported: 1, consentRecorded: 0 });
    });

    it('validateOnly reports consent rows as valid, never as imported or recorded', async () => {
      const ctx = build();
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,yes', 'B,9876543211,,yes')),
        dto({ validateOnly: true }),
      );
      expect(result).toMatchObject({
        valid: 2,
        imported: 0,
        consentRecorded: 0,
      });
      expect(ctx.candidateCreate).not.toHaveBeenCalled();
      expect(ctx.consentCreate).not.toHaveBeenCalled();
    });

    it('keeps the sentence of a 400 from the candidate create as INVALID, not FAILED', async () => {
      const ctx = build({
        create: () => {
          throw new BadRequestException(
            'The date of birth cannot be in the future.',
          );
        },
      });
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,')),
        dto(),
      );
      expect(result.rejected).toMatchObject([
        {
          row: 2,
          code: 'INVALID',
          reason: 'The date of birth cannot be in the future.',
        },
      ]);
      expect(result).toMatchObject({ imported: 0, valid: 0 });
    });

    it('reports a conflict that is neither duplicate sentence as a generic FAILED row, not PHONE_TAKEN', async () => {
      const ctx = build({
        create: () => {
          throw new ConflictException('Some other conflict.');
        },
      });
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,')),
        dto(),
      );
      expect(result.rejected).toMatchObject([
        { row: 2, code: 'FAILED', reason: IMPORT_ROW_FAILED },
      ]);
      expect(result).toMatchObject({ imported: 0, valid: 0 });
    });

    it('reports a 409 at the submission step as NOT_SUBMITTED with its own message', async () => {
      const ctx = build({
        submit: () => {
          throw new ConflictException('Already submitted to this job.');
        },
      });
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,yes')),
        dto({ requirementId: REQUIREMENT_ID }),
      );
      expect(result.rejected).toMatchObject([
        {
          row: 2,
          code: 'NOT_SUBMITTED',
          reason: 'Already submitted to this job.',
        },
      ]);
      expect(result).toMatchObject({ imported: 0, submitted: 0, valid: 0 });
    });

    it('a file where every row is refused imports and submits nothing and opens no transaction', async () => {
      const ctx = build();
      const result = await ctx.service.run(
        caller,
        file(csv(',9876543210,,', 'B,notaphone,,', 'C,,,')),
        dto({ requirementId: REQUIREMENT_ID }),
      );
      expect(result).toMatchObject({
        total: 3,
        imported: 0,
        valid: 0,
        submitted: 0,
      });
      expect(result.rejected).toHaveLength(3);
      expect(ctx.transaction).not.toHaveBeenCalled();
    });

    it('a validateOnly run with a vendor looks the vendor up but writes no vendor fields', async () => {
      const ctx = build({ vendor: { id: VENDOR_ID, recruiterId: 'rec-1' } });
      const result = await ctx.service.run(
        caller,
        file(csv('A,9876543210,,')),
        dto({ validateOnly: true, vendorId: VENDOR_ID, vendorConsent: true }),
      );
      expect(ctx.vendorFindFirst).toHaveBeenCalledTimes(1);
      expect(ctx.candidateCreate).not.toHaveBeenCalled();
      expect(result).toMatchObject({ valid: 1, imported: 0 });
    });
  });
});
