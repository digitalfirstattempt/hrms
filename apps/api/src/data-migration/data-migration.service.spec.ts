import {
  DATA_MIGRATION_ENTITIES,
  DATA_MIGRATION_EXTERNAL_ID_MAX,
  MANAGEMENT_ROLES,
  RECRUITING_ROLES,
} from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { closeInterviewOnMove } from '../submissions/interview-completed-move.js';
import { moveStage } from '../submissions/stage-move.js';
import {
  NOT_APPROVED,
  NOT_OPEN,
  NO_REQUIREMENT,
} from '../submissions/submissions.service.js';
import { IMPORT_ROW_FAILED as IMPORT_FAILED } from '../candidate-import/candidate-import.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { CandidatesService } from '../candidates/candidates.service.js';
import type { ClientsService } from '../clients/clients.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RequirementsService } from '../requirements/requirements.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import {
  DataMigrationService,
  MASKED,
  MIGRATION_ALREADY_IN,
  MIGRATION_CLIENT_FIRST,
  MIGRATION_CONSENT_NOTE,
  MIGRATION_ID_TOO_LONG,
  MIGRATION_JOB_FIRST,
  MIGRATION_NEEDS_ID,
  MIGRATION_NOTHING_TO_FILL,
  MIGRATION_NOT_FOUND,
  MIGRATION_RECORD_GONE,
  MIGRATION_STAGE_NOTE,
  MIGRATION_UPDATE_NO_CANDIDATES,
  NOT_AN_OWNER,
  NOT_A_MANAGER,
  sameNameWarnings,
} from './data-migration.service.js';
import {
  MIGRATION_STAGE_JOINED,
  MIGRATION_STAGE_NEEDS_JOB,
} from './data-migration-rows.js';

vi.mock('../submissions/interview-completed-move.js', () => ({
  closeInterviewOnMove: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../submissions/stage-move.js', () => ({
  moveStage: vi.fn().mockResolvedValue(undefined),
}));

const owner = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  role: 'BOSS',
} as SessionUser;

function build() {
  const update = vi.fn().mockResolvedValue({});
  const prisma = {
    migrationRecord: { findMany: vi.fn().mockResolvedValue([]) },
    migrationRun: {
      create: vi.fn().mockResolvedValue({ id: 'run1' }),
      update,
    },
  } as unknown as PrismaService;
  const service = new DataMigrationService(
    prisma,
    {} as ClientsService,
    {} as RequirementsService,
    {} as CandidatesService,
    {} as SubmissionsService,
  );
  return { service, update };
}

const file = (csv: string) => ({
  originalname: 'x.csv',
  size: csv.length,
  buffer: Buffer.from(csv),
});

describe('DataMigrationService.run', () => {
  it('records one outcome per row even when preparing a row throws', async () => {
    const { service, update } = build();
    let call = 0;
    vi.spyOn(
      service as unknown as { preparer: () => Promise<unknown> },
      'preparer',
    ).mockResolvedValue(async () => {
      call += 1;
      if (call === 2) throw new Error('boom');
      return { reason: 'Enter the client name.' };
    });
    const result = await service.run(
      owner,
      file('Id,Company\nA1,x\nA2,y\nA3,z'),
      {
        entity: 'CLIENT',
        mapping: JSON.stringify({ externalId: 'Id', name: 'Company' }),
      },
    );
    expect(result.total).toBe(3);
    expect(result.created + result.skipped + result.failed).toBe(3);
    expect(result.failed).toBe(3);
    const saved = update.mock.calls[0][0].data;
    expect(saved.failedRows).toBe(3);
    expect(saved.outcomes).toHaveLength(3);
  });

  it('stores failed rows without phone, email or pay cells', async () => {
    const { service, update } = build();
    vi.spyOn(
      service as unknown as { preparer: () => Promise<unknown> },
      'preparer',
    ).mockResolvedValue(async () => ({ reason: 'bad' }));
    await service.run(
      owner,
      file('Id,Name,Mobile,Email,CTC\nK1,Deepa,98765,d@x.test,450000'),
      {
        entity: 'CANDIDATE',
        mapping: JSON.stringify({
          externalId: 'Id',
          name: 'Name',
          phone: 'Mobile',
          email: 'Email',
          currentCtc: 'CTC',
        }),
      },
    );
    const [row] = update.mock.calls[0][0].data.outcomes;
    expect(row.cells).toEqual(['K1', 'Deepa', MASKED, MASKED, MASKED]);
  });
});

describe('sameNameWarnings', () => {
  const row = (line: number, id: string, name: string) => ({
    line,
    cells: { externalId: id, name },
  });
  it('warns for one name under two ids, not for a repeated id or a blank name', () => {
    expect(
      sameNameWarnings([
        row(2, 'A', 'Deepa Mills'),
        row(3, 'B', ' deepa mills '),
        row(4, 'A', 'Deepa Mills'),
        row(5, 'C', ''),
        row(6, 'D', ''),
      ]),
    ).toEqual([
      'Rows 2 and 3 have the same client name "deepa mills" with different ids. They are imported as two clients.',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Full-service cases: the real preparer and fillBlanks run against a mocked PrismaService and mocked entity services.
// ---------------------------------------------------------------------------------------------------------------------

const AGENCY = owner.agencyId;
const CLIENT_UUID = '3f2b8a52-6f5e-4c61-9d7a-0c1f6f0a1b2c';

type Link = { externalId: string; recordId: string };

function harness(links: { CLIENT?: Link[]; REQUIREMENT?: Link[] } = {}) {
  const prisma = {
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
    migrationRecord: {
      findMany: vi.fn(({ where }: { where: { entity: string } }) =>
        Promise.resolve(links[where.entity as 'CLIENT' | 'REQUIREMENT'] ?? []),
      ),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    migrationRun: {
      create: vi.fn().mockResolvedValue({ id: 'run1' }),
      update: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    requirement: {
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    client: {
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    candidateConsentEvent: { create: vi.fn().mockResolvedValue({}) },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: unknown) => unknown)(prisma)
      : Promise.all(arg as unknown[]),
  );
  const clients = { create: vi.fn().mockResolvedValue({ id: 'new-client' }) };
  const requirements = {
    create: vi.fn().mockResolvedValue({ id: 'new-req' }),
  };
  const candidates = {
    create: vi.fn().mockResolvedValue({ id: 'new-cand' }),
    assertUnique: vi.fn().mockResolvedValue(undefined),
  };
  const submissions = { create: vi.fn().mockResolvedValue({ id: 'sub1' }) };
  const service = new DataMigrationService(
    prisma as unknown as PrismaService,
    clients as unknown as ClientsService,
    requirements as unknown as RequirementsService,
    candidates as unknown as CandidatesService,
    submissions as unknown as SubmissionsService,
  );
  return { service, prisma, clients, requirements, candidates, submissions };
}

const saved = (h: ReturnType<typeof harness>) =>
  h.prisma.migrationRun.update.mock.calls[0][0].data;

const CLIENT_MAP = JSON.stringify({ externalId: 'Id', name: 'Company' });
const clientDto = (over: Record<string, unknown> = {}) => ({
  entity: 'CLIENT' as const,
  mapping: CLIENT_MAP,
  ...over,
});
const CAND_MAP = {
  externalId: 'Id',
  name: 'Name',
  phone: 'Mobile',
};
const candDto = (
  map: Record<string, string> = {},
  over: Record<string, unknown> = {},
) => ({
  entity: 'CANDIDATE' as const,
  mapping: JSON.stringify({ ...CAND_MAP, ...map }),
  consentSource: 'WRITTEN' as const,
  ...over,
});

describe('DataMigrationService.run: request checks', () => {
  it('refuses a consent column with no consent source before a run row is made', async () => {
    const h = harness();
    await expect(
      h.service.run(
        owner,
        file('Id,Name,Mobile,Ok\nK1,Deepa,9876543210,yes'),
        candDto({ consent: 'Ok' }, { consentSource: undefined }),
      ),
    ).rejects.toThrow(BadRequestException);
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
  });

  it('refuses update mode for candidates with 400 and creates no run', async () => {
    const h = harness();
    await expect(
      h.service.run(
        owner,
        file('Id,Name,Mobile\nK1,Deepa,9876543210'),
        candDto({}, { updateExisting: true }),
      ),
    ).rejects.toThrow(new BadRequestException(MIGRATION_UPDATE_NO_CANDIDATES));
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
    expect(h.candidates.create).not.toHaveBeenCalled();
  });

  it('refuses a missing file with 400 and a column mapped but absent', async () => {
    const h = harness();
    await expect(h.service.run(owner, undefined, clientDto())).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      h.service.run(owner, file('Id,Other\nA1,x'), clientDto()),
    ).rejects.toThrow(BadRequestException);
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
  });
});

describe('DataMigrationService.run: ids', () => {
  it('fails a row with no id, keeps its cells, and never prepares it', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company\n,Acme'),
      clientDto(),
    );
    expect(result.rows).toEqual([
      {
        row: 2,
        externalId: '',
        outcome: 'FAILED',
        reason: MIGRATION_NEEDS_ID,
        person: '',
        cells: ['', 'Acme'],
      },
    ]);
    expect(h.clients.create).not.toHaveBeenCalled();
    expect(h.prisma.migrationRecord.findMany).not.toHaveBeenCalled();
  });

  it('refuses an id one character over the limit and accepts one exactly at it', async () => {
    const h = harness();
    const atMax = 'a'.repeat(DATA_MIGRATION_EXTERNAL_ID_MAX);
    const tooLong = atMax + 'b';
    const result = await h.service.run(
      owner,
      file(`Id,Company\n${tooLong},Acme\n${atMax},Beta`),
      clientDto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: MIGRATION_ID_TOO_LONG,
    });
    expect(result.rows[1]).toMatchObject({ outcome: 'CREATED' });
    expect(h.clients.create).toHaveBeenCalledTimes(1);
    // The over-long id is never looked up.
    expect(h.prisma.migrationRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ externalId: { in: [atMax] } }),
      }),
    );
  });

  it('fails the second row that repeats an id in the same file and names the first row', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme\nA1,Beta'),
      clientDto(),
    );
    expect(result.rows.map((r) => r.outcome)).toEqual(['CREATED', 'FAILED']);
    expect(result.rows[1].reason).toBe(
      'This id is already on row 2 of this file.',
    );
    expect(h.clients.create).toHaveBeenCalledTimes(1);
  });

  it('skips an id already linked when update mode is off, with no write', async () => {
    const h = harness({ CLIENT: [{ externalId: 'A1', recordId: 'c1' }] });
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_ALREADY_IN,
    });
    expect(result.skipped).toBe(1);
    expect(h.clients.create).not.toHaveBeenCalled();
    expect(h.prisma.client.findFirst).not.toHaveBeenCalled();
    expect(h.prisma.migrationRecord.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        entity: 'CLIENT',
        externalId: { in: ['A1'] },
        releasedAt: null,
      },
      select: { externalId: true, recordId: true },
    });
  });
});

describe('DataMigrationService.run: dry run and saving', () => {
  it('a dry run writes no run row and no record, and returns no run id', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto({ validateOnly: true }),
    );
    expect(result).toMatchObject({
      validateOnly: true,
      runId: null,
      created: 1,
      total: 1,
    });
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
    expect(h.prisma.migrationRun.update).not.toHaveBeenCalled();
    expect(h.prisma.migrationRecord.create).not.toHaveBeenCalled();
    expect(h.clients.create).not.toHaveBeenCalled();
  });

  it('a real run creates the run row with zero counts, writes each record with its link, and saves the counts', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto(),
    );
    expect(h.prisma.migrationRun.create).toHaveBeenCalledWith({
      data: {
        entity: 'CLIENT',
        fileName: 'x.csv',
        headers: ['Id', 'Company'],
        sourceRows: 1,
        createdRows: 0,
        updatedRows: 0,
        skippedRows: 0,
        failedRows: 0,
        outcomes: [],
        createdById: owner.id,
      },
      select: { id: true },
    });
    expect(h.clients.create).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ name: 'Acme' }),
      h.prisma,
      true,
    );
    expect(h.prisma.migrationRecord.create).toHaveBeenCalledWith({
      data: {
        entity: 'CLIENT',
        externalId: 'A1',
        recordId: 'new-client',
        runId: 'run1',
        agencyId: AGENCY,
        settledAt: expect.any(Date),
      },
    });
    expect(result).toMatchObject({ runId: 'run1', created: 1 });
    const data = saved(h);
    expect(data).toMatchObject({
      createdRows: 1,
      updatedRows: 0,
      skippedRows: 0,
      failedRows: 0,
    });
    expect(data.finishedAt).toBeInstanceOf(Date);
  });

  it('truncates the stored file name to 200 characters', async () => {
    const h = harness();
    await h.service.run(
      owner,
      {
        originalname: 'f'.repeat(250),
        size: 10,
        buffer: Buffer.from('Id,Company\nA1,Acme'),
      },
      clientDto(),
    );
    expect(
      h.prisma.migrationRun.create.mock.calls[0][0].data.fileName,
    ).toHaveLength(200);
  });

  it('counts always add up to the source rows', async () => {
    const h = harness({ CLIENT: [{ externalId: 'A2', recordId: 'c2' }] });
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme\nA2,Beta\n,Gamma\nA1,Delta'),
      clientDto(),
    );
    expect(result.total).toBe(4);
    expect(
      result.created + result.updated + result.skipped + result.failed,
    ).toBe(4);
    expect(result).toMatchObject({ created: 1, skipped: 1, failed: 2 });
  });
});

describe('DataMigrationService.run: row errors', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => {
    logSpy.mockRestore();
  });

  it('fails a row with an HttpException below 500 using its message, and goes on without logging', async () => {
    const h = harness();
    h.clients.create.mockRejectedValueOnce(
      new BadRequestException('Choose an active manager.'),
    );
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme\nA2,Beta'),
      clientDto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: 'Choose an active manager.',
    });
    expect(result.rows[1].outcome).toBe('CREATED');
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('a plain error never escapes run(): the row fails with the generic sentence, the name is logged, and the run is saved', async () => {
    const h = harness();
    h.clients.create.mockRejectedValueOnce(new Error('secret db detail'));
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto(),
    );
    expect(result.rows[0]).toMatchObject({ outcome: 'FAILED' });
    expect(result.rows[0].reason).toBe(IMPORT_FAILED);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0][0]).toContain('Error');
    expect(logSpy.mock.calls[0][0]).not.toContain('secret db detail');
    expect(saved(h).failedRows).toBe(1);
  });

  const p2002 = () =>
    new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test',
    });

  it('a unique violation whose id is now linked is SKIPPED (a second import won the race)', async () => {
    const h = harness();
    h.clients.create.mockRejectedValueOnce(p2002());
    h.prisma.migrationRecord.count.mockResolvedValue(1);
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_ALREADY_IN,
    });
    expect(h.prisma.migrationRecord.count).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        entity: 'CLIENT',
        externalId: 'A1',
        releasedAt: null,
      },
    });
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('a unique violation whose id is not linked FAILS with the generic sentence and is logged', async () => {
    const h = harness();
    h.clients.create.mockRejectedValueOnce(p2002());
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: IMPORT_FAILED,
    });
    expect(logSpy).toHaveBeenCalledTimes(1);
  });

  it('a 409 from the write is shown with its own message', async () => {
    const h = harness();
    h.clients.create.mockRejectedValueOnce(new ConflictException('x'));
    const ok = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto(),
    );
    expect(ok.rows[0].reason).toBe('x');
  });

  it('fails a row with the sentence when the DTO rules refuse it, and writes nothing for it', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,'),
      clientDto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: 'Enter the client name.',
    });
    expect(h.clients.create).not.toHaveBeenCalled();
  });
});

describe('DataMigrationService.run: update mode (fill blanks)', () => {
  const linked = { CLIENT: [{ externalId: 'A1', recordId: 'c1' }] };
  const FILL_MAP = JSON.stringify({
    externalId: 'Id',
    name: 'Company',
    city: 'City',
    gstin: 'GST',
  });
  const dto = (over: Record<string, unknown> = {}) =>
    clientDto({ mapping: FILL_MAP, updateExisting: true, ...over });
  const blank = {
    industry: null,
    gstin: '',
    address: null,
    city: null,
    state: null,
  };
  let logSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => logSpy.mockRestore());

  it('fills only blank fields, guarded by agency, archive and blank-again at write time', async () => {
    const h = harness(linked);
    h.prisma.client.findFirst.mockResolvedValue({ ...blank, city: 'Pune' });
    const result = await h.service.run(
      owner,
      file('Id,Company,City,GST\nA1,Acme,Mumbai,27AAPFU0939F1ZV'),
      dto(),
    );
    // City already has a value so it is never touched; the GSTIN was empty.
    expect(h.prisma.client.findFirst).toHaveBeenCalledWith({
      where: { id: 'c1', agencyId: AGENCY, archivedAt: null },
      select: {
        industry: true,
        gstin: true,
        address: true,
        city: true,
        state: true,
      },
    });
    expect(h.prisma.client.updateMany).toHaveBeenCalledTimes(1);
    expect(h.prisma.client.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'c1',
        agencyId: AGENCY,
        archivedAt: null,
        OR: [{ gstin: null }, { gstin: '' }],
      },
      data: { gstin: '27AAPFU0939F1ZV' },
    });
    expect(result.rows[0]).toMatchObject({
      outcome: 'UPDATED',
      reason: 'Filled: GSTIN.',
    });
    expect(result).toMatchObject({ updated: 1, created: 0 });
    expect(saved(h).updatedRows).toBe(1);
    expect(h.clients.create).not.toHaveBeenCalled();
  });

  it('a dry run reports the fields but never calls updateMany', async () => {
    const h = harness(linked);
    h.prisma.client.findFirst.mockResolvedValue(blank);
    const result = await h.service.run(
      owner,
      file('Id,Company,City,GST\nA1,Acme,Pune,27AAPFU0939F1ZV'),
      dto({ validateOnly: true }),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'UPDATED',
      reason: 'Filled: GSTIN, city.',
    });
    expect(h.prisma.client.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
  });

  it('skips with RECORD_GONE when the linked client is archived or missing', async () => {
    const h = harness(linked);
    const result = await h.service.run(
      owner,
      file('Id,Company,City,GST\nA1,Acme,Pune,'),
      dto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_RECORD_GONE,
    });
  });

  it('skips with NOTHING_TO_FILL when every field has a value, or the row has nothing new', async () => {
    const h = harness(linked);
    h.prisma.client.findFirst.mockResolvedValue({
      ...blank,
      gstin: 'X',
      city: 'Pune',
    });
    const result = await h.service.run(
      owner,
      file('Id,Company,City,GST\nA1,Acme,Mumbai,27AAPFU0939F1ZV'),
      dto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_NOTHING_TO_FILL,
    });
    expect(h.prisma.client.updateMany).not.toHaveBeenCalled();
  });

  it('a blank cell never clears a value and never counts as filled', async () => {
    const h = harness(linked);
    h.prisma.client.findFirst.mockResolvedValue(blank);
    const result = await h.service.run(
      owner,
      file('Id,Company,City,GST\nA1,Acme,,'),
      dto(),
    );
    expect(h.prisma.client.updateMany).not.toHaveBeenCalled();
    expect(result.rows[0].reason).toBe(MIGRATION_NOTHING_TO_FILL);
  });

  it('a field a person filled since the read (updateMany count 0) is not reported as filled', async () => {
    const h = harness(linked);
    h.prisma.client.findFirst.mockResolvedValue(blank);
    h.prisma.client.updateMany.mockResolvedValue({ count: 0 });
    const result = await h.service.run(
      owner,
      file('Id,Company,City,GST\nA1,Acme,,27AAPFU0939F1ZV'),
      dto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_NOTHING_TO_FILL,
    });
  });

  it('fails the row with the DTO sentence when the row itself is invalid', async () => {
    const h = harness(linked);
    const result = await h.service.run(
      owner,
      file('Id,Company,City,GST\nA1,Acme,Pune,123'),
      dto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: 'Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.',
    });
    expect(h.prisma.client.findFirst).not.toHaveBeenCalled();
  });

  it('a throw while filling fails only that row, logs the name only, and the run goes on', async () => {
    const h = harness({
      CLIENT: [
        { externalId: 'A1', recordId: 'c1' },
        { externalId: 'A3', recordId: 'c3' },
      ],
    });
    h.prisma.client.findFirst
      .mockResolvedValueOnce(blank)
      .mockRejectedValueOnce(new Error('db down secret'));
    const result = await h.service.run(
      owner,
      file('Id,Company,City,GST\nA1,Acme,Pune,\nA2,Beta,,\nA3,Gamma,Pune,'),
      dto(),
    );
    // A2 is not linked, so it is a create; A1 is filled and A3 fails.
    expect(result.rows.map((r) => r.outcome)).toEqual([
      'UPDATED',
      'CREATED',
      'FAILED',
    ]);
    expect(result.rows[2].reason).toBe(IMPORT_FAILED);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0][0]).not.toContain('secret');
  });

  it('fills a job: location and description only, scoped through its client, never with an unarchived-client filter missing for the write', async () => {
    const h = harness({
      REQUIREMENT: [{ externalId: 'J1', recordId: 'r1' }],
      CLIENT: [{ externalId: 'C1', recordId: CLIENT_UUID }],
    });
    h.prisma.requirement.findFirst.mockResolvedValue({
      clientId: CLIENT_UUID,
      location: null,
      description: 'kept',
    });
    const result = await h.service.run(
      owner,
      file('Id,Client,Title,Loc,Desc\nJ1,C1,Cook,Pune,New text'),
      {
        entity: 'REQUIREMENT',
        updateExisting: true,
        mapping: JSON.stringify({
          externalId: 'Id',
          clientExternalId: 'Client',
          title: 'Title',
          location: 'Loc',
          description: 'Desc',
        }),
      },
    );
    expect(h.prisma.requirement.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'r1',
        client: { agencyId: AGENCY },
        archivedAt: null,
      },
      select: { clientId: true, location: true, description: true },
    });
    expect(h.prisma.requirement.updateMany).toHaveBeenCalledTimes(1);
    expect(h.prisma.requirement.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'r1',
        client: { agencyId: AGENCY },
        archivedAt: null,
        OR: [{ location: null }, { location: '' }],
      },
      data: { location: 'Pune' },
    });
    expect(result.rows[0]).toMatchObject({
      outcome: 'UPDATED',
      reason: 'Filled: location.',
    });
  });

  it('a linked job that is archived or gone is RECORD_GONE; a bad openings cell fails the row', async () => {
    const h = harness({
      REQUIREMENT: [{ externalId: 'J1', recordId: 'r1' }],
      CLIENT: [{ externalId: 'C1', recordId: CLIENT_UUID }],
    });
    const req = (openings: string) => ({
      entity: 'REQUIREMENT' as const,
      updateExisting: true,
      mapping: JSON.stringify({
        externalId: 'Id',
        clientExternalId: 'Client',
        title: 'Title',
        openings: 'N',
      }),
      _csv: `Id,Client,Title,N\nJ1,C1,Cook,${openings}`,
    });
    const gone = req('2');
    const r1 = await h.service.run(owner, file(gone._csv), {
      entity: gone.entity,
      updateExisting: true,
      mapping: gone.mapping,
    });
    expect(r1.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_RECORD_GONE,
    });
    h.prisma.requirement.findFirst.mockResolvedValue({
      clientId: CLIENT_UUID,
      location: null,
      description: null,
    });
    const bad = req('many');
    const r2 = await h.service.run(owner, file(bad._csv), {
      entity: bad.entity,
      updateExisting: true,
      mapping: bad.mapping,
    });
    expect(r2.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: 'Enter the openings as a whole number.',
    });
  });
});

describe('DataMigrationService.run: clients and their Manager', () => {
  const MGR_MAP = JSON.stringify({
    externalId: 'Id',
    name: 'Company',
    ownerEmail: 'Mgr',
  });

  it('looks the Manager up once per file, in the caller agency, lower-cased, active and management roles only', async () => {
    const h = harness();
    h.prisma.user.findMany.mockResolvedValue([
      { id: 'm1', name: 'Deepa', email: 'deepa@x.test' },
    ]);
    const result = await h.service.run(
      owner,
      file('Id,Company,Mgr\nA1,Acme,Deepa@X.test\nA2,Beta,DEEPA@x.test'),
      clientDto({ mapping: MGR_MAP }),
    );
    expect(h.prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(h.prisma.user.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        email: { in: ['deepa@x.test'] },
        role: { in: [...MANAGEMENT_ROLES] },
        archivedAt: null,
      },
      select: { id: true, name: true, email: true },
    });
    expect(h.clients.create).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ name: 'Acme', managerId: 'm1' }),
      h.prisma,
      true,
    );
    expect(result.rows[0].person).toBe('Deepa');
    // The person is stored on the outcome for the report.
    expect(saved(h).outcomes[0].person).toBe('Deepa');
  });

  it('fails a row whose email names no active manager, with NOT_A_MANAGER, and does not create it', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company,Mgr\nA1,Acme,nobody@x.test'),
      clientDto({ mapping: MGR_MAP }),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: NOT_A_MANAGER,
    });
    expect(h.clients.create).not.toHaveBeenCalled();
  });

  it('keeps the caller as owner when the email is empty, and does not query users', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company,Mgr\nA1,Acme,'),
      clientDto({ mapping: MGR_MAP }),
    );
    expect(h.prisma.user.findMany).not.toHaveBeenCalled();
    const dto = h.clients.create.mock.calls[0][1];
    expect(dto.managerId).toBeUndefined();
    expect(result.rows[0]).toMatchObject({ outcome: 'CREATED', person: '' });
  });

  it('warns about one name under two ids, once, for a client file only', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme\nA2,acme'),
      clientDto(),
    );
    expect(result.warnings).toEqual([
      'Rows 2 and 3 have the same client name "acme" with different ids. They are imported as two clients.',
    ]);
  });
});

describe('DataMigrationService.run: jobs', () => {
  const JOB_MAP = JSON.stringify({
    externalId: 'Id',
    clientExternalId: 'Client',
    title: 'Title',
  });
  const dto = (over: Record<string, unknown> = {}) => ({
    entity: 'REQUIREMENT' as const,
    mapping: JOB_MAP,
    ...over,
  });

  it('fails a job whose client id was not imported, with CLIENT_FIRST', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Client,Title\nJ1,C9,Cook'),
      dto(),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: MIGRATION_CLIENT_FIRST,
    });
    expect(h.requirements.create).not.toHaveBeenCalled();
  });

  it('creates a job under the linked client, in the caller transaction', async () => {
    const h = harness({
      CLIENT: [{ externalId: 'C1', recordId: CLIENT_UUID }],
    });
    const result = await h.service.run(
      owner,
      file('Id,Client,Title\nJ1,C1,Cook'),
      dto(),
    );
    expect(h.requirements.create).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        clientId: CLIENT_UUID,
        title: 'Cook',
        openings: 1,
      }),
      h.prisma,
    );
    expect(result.rows[0].outcome).toBe('CREATED');
    expect(h.prisma.migrationRecord.create.mock.calls[0][0].data).toMatchObject(
      {
        entity: 'REQUIREMENT',
        recordId: 'new-req',
      },
    );
  });

  it('the linked-client lookup is scoped to the agency, the CLIENT kind and unreleased links', async () => {
    const h = harness();
    await h.service.run(owner, file('Id,Client,Title\nJ1,C9,Cook'), dto());
    expect(h.prisma.migrationRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          agencyId: AGENCY,
          entity: 'CLIENT',
          externalId: { in: ['C9'] },
          releasedAt: null,
        },
      }),
    );
  });

  it('a dry run checks that the client is still active and fails the row when not', async () => {
    const h = harness({
      CLIENT: [{ externalId: 'C1', recordId: CLIENT_UUID }],
    });
    const result = await h.service.run(
      owner,
      file('Id,Client,Title\nJ1,C1,Cook'),
      dto({ validateOnly: true }),
    );
    expect(h.prisma.client.findFirst).toHaveBeenCalledWith({
      where: { id: CLIENT_UUID, agencyId: AGENCY, archivedAt: null },
      select: { id: true },
    });
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: 'Choose an active client.',
    });
    expect(h.requirements.create).not.toHaveBeenCalled();
  });

  it('a dry run passes when the client is active', async () => {
    const h = harness({
      CLIENT: [{ externalId: 'C1', recordId: CLIENT_UUID }],
    });
    h.prisma.client.findFirst.mockResolvedValue({ id: CLIENT_UUID });
    const result = await h.service.run(
      owner,
      file('Id,Client,Title\nJ1,C1,Cook'),
      dto({ validateOnly: true }),
    );
    expect(result.rows[0].outcome).toBe('CREATED');
  });
});

describe('DataMigrationService.run: candidates', () => {
  const csv = (rows: string) =>
    file(`Id,Name,Mobile,Job,Stage,Owner,Ok\n${rows}`);
  const FULL = {
    jobExternalId: 'Job',
    stage: 'Stage',
    ownerEmail: 'Owner',
    consent: 'Ok',
  };
  const jobs = { REQUIREMENT: [{ externalId: 'J1', recordId: 'req1' }] };

  it('creates a candidate for the caller when no owner is named, with no submission and no consent row', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      csv('K1,Deepa,9876543210,,,,'),
      candDto(FULL),
    );
    expect(h.candidates.create).toHaveBeenCalledWith(
      { id: owner.id, agencyId: AGENCY },
      expect.objectContaining({ name: 'Deepa', phone: '9876543210' }),
      h.prisma,
    );
    expect(h.submissions.create).not.toHaveBeenCalled();
    expect(h.prisma.candidateConsentEvent.create).not.toHaveBeenCalled();
    expect(result.rows[0].outcome).toBe('CREATED');
  });

  it('gives the candidate to the named Recruiter and looks owners up in recruiting roles only', async () => {
    const h = harness();
    h.prisma.user.findMany.mockResolvedValue([
      { id: 'rec1', name: 'Deepa', email: 'deepa@x.test' },
    ]);
    const result = await h.service.run(
      owner,
      csv('K1,Deepa,9876543210,,,Deepa@x.test,'),
      candDto(FULL),
    );
    expect(h.prisma.user.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        email: { in: ['deepa@x.test'] },
        role: { in: [...RECRUITING_ROLES] },
        archivedAt: null,
      },
      select: { id: true, name: true, email: true },
    });
    expect(h.candidates.create.mock.calls[0][0]).toEqual({
      id: 'rec1',
      agencyId: AGENCY,
    });
    expect(result.rows[0].person).toBe('Deepa');
  });

  it('fails an owner email that names nobody allowed (e.g. an Accounts user), with NOT_AN_OWNER', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      csv('K1,Deepa,9876543210,,,acct@x.test,'),
      candDto(FULL),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: NOT_AN_OWNER,
    });
    expect(h.candidates.create).not.toHaveBeenCalled();
  });

  it('fails a job id that was not imported with JOB_FIRST', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      csv('K1,Deepa,9876543210,J9,,,'),
      candDto(FULL),
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: MIGRATION_JOB_FIRST,
    });
    expect(h.candidates.create).not.toHaveBeenCalled();
  });

  it('fails a stage with no job id, and a Joined stage, and an unknown stage', async () => {
    const h = harness(jobs);
    const result = await h.service.run(
      owner,
      csv(
        'K1,Deepa,9876543210,,Screening,,\nK2,Deepa,9876543211,J1,Joined,,\nK3,Deepa,9876543212,J1,Flying,,',
      ),
      candDto(FULL),
    );
    expect(result.rows.map((r) => r.reason)).toEqual([
      MIGRATION_STAGE_NEEDS_JOB,
      MIGRATION_STAGE_JOINED,
      expect.stringContaining('This stage is not one of'),
    ]);
    expect(result.failed).toBe(3);
    expect(h.candidates.create).not.toHaveBeenCalled();
  });

  it('a job id and a stage make a submission, then move it from Interested as history', async () => {
    const h = harness(jobs);
    const result = await h.service.run(
      owner,
      csv('K1,Deepa,9876543210,J1,CV submitted,,'),
      candDto(FULL),
    );
    expect(h.submissions.create).toHaveBeenCalledWith(
      owner,
      { candidateId: 'new-cand', requirementId: 'req1' },
      h.prisma,
    );
    expect(moveStage).toHaveBeenCalledWith(h.prisma, {
      submissionId: 'sub1',
      from: 'INTERESTED',
      to: 'CV_SUBMITTED',
      changedById: owner.id,
      note: MIGRATION_STAGE_NOTE,
    });
    expect(closeInterviewOnMove).not.toHaveBeenCalled();
    expect(result.rows[0].outcome).toBe('CREATED');
  });

  it('a candidate imported at Interview completed gets an outcome, so it is on Lineups (T-2521)', async () => {
    const h = harness(jobs);
    await h.service.run(
      owner,
      csv('K1,Deepa,9876543210,J1,Interview completed,,'),
      candDto(FULL),
    );
    expect(closeInterviewOnMove).toHaveBeenCalledExactlyOnceWith(h.prisma, {
      submissionId: 'sub1',
      from: 'INTERESTED',
      to: 'INTERVIEW_COMPLETED',
      status: null,
      changedById: owner.id,
      note: MIGRATION_STAGE_NOTE,
      now: expect.any(Date),
    });
  });

  it('a job id with no stage creates the submission at Interested and moves nothing', async () => {
    vi.mocked(moveStage).mockClear();
    const h = harness(jobs);
    await h.service.run(owner, csv('K1,Deepa,9876543210,J1,,,'), candDto(FULL));
    expect(h.submissions.create).toHaveBeenCalledTimes(1);
    expect(moveStage).not.toHaveBeenCalled();
  });

  it('writes a granted PROCESSING consent row with the source and the migration note, only for a yes', async () => {
    const h = harness();
    await h.service.run(
      owner,
      csv('K1,Deepa,9876543210,,,,yes\nK2,Deepa,9876543211,,,,no'),
      candDto(FULL, { consentSource: 'WRITTEN' }),
    );
    expect(h.prisma.candidateConsentEvent.create).toHaveBeenCalledTimes(1);
    expect(h.prisma.candidateConsentEvent.create).toHaveBeenCalledWith({
      data: {
        candidateId: 'new-cand',
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'WRITTEN',
        note: MIGRATION_CONSENT_NOTE,
        recordedById: owner.id,
      },
    });
  });

  it('fails the second row that repeats a phone or an email earlier in the file', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file(
        'Id,Name,Mobile,Mail\nK1,Deepa,9876543210,d@x.test\nK2,Deepa,9876543210,e@x.test\nK3,Deepa,9876543211,d@x.test',
      ),
      candDto({ email: 'Mail' }),
    );
    expect(result.rows.map((r) => r.outcome)).toEqual([
      'CREATED',
      'FAILED',
      'FAILED',
    ]);
    expect(result.rows[1].reason).toBe(
      'This phone number is already on row 2 of this file.',
    );
    expect(result.rows[2].reason).toBe(
      'This email is already on row 2 of this file.',
    );
    expect(h.candidates.create).toHaveBeenCalledTimes(1);
  });

  it('a failed row does not reserve its phone for later rows', async () => {
    const h = harness();
    h.candidates.create.mockRejectedValueOnce(
      new BadRequestException('Dup in app.'),
    );
    const result = await h.service.run(
      owner,
      csv('K1,Deepa,9876543210,,,,\nK2,Deepa,9876543210,,,,'),
      candDto(FULL),
    );
    expect(result.rows.map((r) => r.outcome)).toEqual(['FAILED', 'CREATED']);
  });

  describe('dry run', () => {
    const dry = { validateOnly: true };
    const row = 'K1,Deepa,9876543210,J1,,,';

    it('checks uniqueness through the candidates service and writes nothing', async () => {
      const h = harness();
      const result = await h.service.run(
        owner,
        csv('K1,Deepa,9876543210,,,,'),
        candDto(FULL, dry),
      );
      expect(h.candidates.assertUnique).toHaveBeenCalledWith(
        AGENCY,
        '9876543210',
        null,
      );
      expect(h.candidates.create).not.toHaveBeenCalled();
      expect(result).toMatchObject({ created: 1, runId: null });
    });

    it('reports the duplicate sentence thrown by assertUnique', async () => {
      const h = harness();
      h.candidates.assertUnique.mockRejectedValueOnce(
        new ConflictException(
          'A candidate with this phone number already exists.',
        ),
      );
      const result = await h.service.run(
        owner,
        csv('K1,Deepa,9876543210,,,,'),
        candDto(FULL, dry),
      );
      expect(result.rows[0]).toMatchObject({
        outcome: 'FAILED',
        reason: 'A candidate with this phone number already exists.',
      });
    });

    it.each([
      ['a missing job', null, NO_REQUIREMENT],
      [
        'a closed job',
        { status: 'CLOSED', approvalStatus: 'APPROVED' },
        NOT_OPEN,
      ],
      [
        'an unapproved job',
        { status: 'OPEN', approvalStatus: 'PENDING' },
        NOT_APPROVED,
      ],
    ])('refuses %s with its own sentence', async (_name, found, sentence) => {
      const h = harness(jobs);
      h.prisma.requirement.findFirst.mockResolvedValue(found);
      const result = await h.service.run(owner, csv(row), candDto(FULL, dry));
      expect(h.prisma.requirement.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'req1',
          client: { agencyId: AGENCY, archivedAt: null },
          archivedAt: null,
        },
        select: { status: true, approvalStatus: true },
      });
      expect(result.rows[0]).toMatchObject({
        outcome: 'FAILED',
        reason: sentence,
      });
    });

    it('accepts an open, approved job', async () => {
      const h = harness(jobs);
      h.prisma.requirement.findFirst.mockResolvedValue({
        status: 'OPEN',
        approvalStatus: 'APPROVED',
      });
      const result = await h.service.run(owner, csv(row), candDto(FULL, dry));
      expect(result.rows[0].outcome).toBe('CREATED');
      expect(h.submissions.create).not.toHaveBeenCalled();
    });
  });
});

describe('DataMigrationService.run: stored outcomes mask personal columns', () => {
  it('masks phone, email, pay and owner-email cells that have a value, and nothing else', async () => {
    const h = harness();
    await h.service.run(
      owner,
      file(
        'Id,Name,Mobile,Mail,CTC,ECTC,Owner,City\nK1,Deepa,98765,,450000,,x@y.test,Pune',
      ),
      candDto({
        email: 'Mail',
        currentCtc: 'CTC',
        expectedCtc: 'ECTC',
        ownerEmail: 'Owner',
        currentLocation: 'City',
      }),
    );
    const [row] = saved(h).outcomes;
    expect(row.outcome).toBe('FAILED');
    expect(row.cells).toEqual([
      'K1',
      'Deepa',
      MASKED,
      '',
      MASKED,
      '',
      MASKED,
      'Pune',
    ]);
  });

  it('keeps no cells for a row that did not fail', async () => {
    const h = harness();
    await h.service.run(owner, file('Id,Company\nA1,Acme'), clientDto());
    expect(saved(h).outcomes[0].cells).toEqual([]);
  });
});

describe('DataMigrationService.preview', () => {
  it('suggests a mapping and reports the row count without touching the database', () => {
    const h = harness();
    const out = h.service.preview(
      'CLIENT',
      file('Id,Company,City\nA1,Acme,Pune\nA2,Beta,Goa'),
    );
    expect(out).toMatchObject({
      entity: 'CLIENT',
      headers: ['Id', 'Company', 'City'],
      rowCount: 2,
    });
    expect(out.suggestedMapping).toMatchObject({
      name: 'Company',
      city: 'City',
    });
    expect(out.sample[0]).toEqual(['A1', 'Acme', 'Pune']);
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
  });

  it('refuses a missing file with 400', () => {
    expect(() => harness().service.preview('CLIENT', undefined)).toThrow(
      BadRequestException,
    );
  });
});

describe('DataMigrationService.runs', () => {
  it('scopes by the creator agency, filters by entity, and pages with skip and take', async () => {
    const h = harness();
    h.prisma.migrationRun.count.mockResolvedValue(25);
    const result = await h.service.runs(owner, {
      entity: 'CLIENT',
      page: 2,
      pageSize: 10,
    });
    const where = { createdBy: { agencyId: AGENCY }, entity: 'CLIENT' };
    expect(h.prisma.migrationRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 10, take: 10 }),
    );
    expect(h.prisma.migrationRun.count).toHaveBeenCalledWith({ where });
    expect(result).toEqual({ items: [], total: 25, page: 2, pageSize: 10 });
  });

  it('has no entity key in the where when no entity is asked for, and skips the people query on an empty page', async () => {
    const h = harness();
    await h.service.runs(owner, { page: 1, pageSize: 20 });
    expect(h.prisma.migrationRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { createdBy: { agencyId: AGENCY } },
        skip: 0,
        take: 20,
      }),
    );
    expect(h.prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('DataMigrationService.summary', () => {
  it('returns every entity with zero defaults when there are no runs', async () => {
    const h = harness();
    const { items } = await h.service.summary(owner);
    expect(items.map((i) => i.entity)).toEqual([...DATA_MIGRATION_ENTITIES]);
    for (const item of items) {
      expect(item).toMatchObject({
        runs: 0,
        sourceRows: 0,
        created: 0,
        skipped: 0,
        failed: 0,
        linked: 0,
      });
    }
    expect(h.prisma.migrationRun.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { createdBy: { agencyId: AGENCY } } }),
    );
    expect(h.prisma.migrationRecord.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { releasedAt: null, agencyId: AGENCY },
      }),
    );
  });

  it('adds up the sums per entity and the unreleased links', async () => {
    const h = harness();
    h.prisma.migrationRun.groupBy.mockResolvedValue([
      {
        entity: 'CLIENT',
        _count: { _all: 2 },
        _sum: { sourceRows: 10, createdRows: 6, skippedRows: 3, failedRows: 1 },
      },
    ]);
    h.prisma.migrationRecord.groupBy.mockResolvedValue([
      { entity: 'CLIENT', _count: { _all: 6 } },
    ]);
    const { items } = await h.service.summary(owner);
    expect(items.find((i) => i.entity === 'CLIENT')).toEqual({
      entity: 'CLIENT',
      runs: 2,
      sourceRows: 10,
      created: 6,
      skipped: 3,
      failed: 1,
      linked: 6,
    });
    expect(items.find((i) => i.entity === 'CANDIDATE')?.runs).toBe(0);
  });
});

describe('DataMigrationService.report', () => {
  const run = (over: Record<string, unknown> = {}) => ({
    entity: 'CLIENT',
    headers: ['Id', 'Company'],
    outcomes: [
      {
        row: 2,
        externalId: 'A1',
        outcome: 'CREATED',
        reason: '',
        person: 'Deepa',
        cells: [],
      },
    ],
    outcomesPurgedAt: null,
    sourceRows: 1,
    createdRows: 1,
    updatedRows: 0,
    skippedRows: 0,
    failedRows: 0,
    createdAt: new Date('2026-11-30T10:00:00Z'),
    ...over,
  });

  it('is a 404 when the run is not in the caller agency, and the lookup carries the agency', async () => {
    const h = harness();
    await expect(h.service.report(owner, 'r1')).rejects.toThrow(
      new NotFoundException(MIGRATION_NOT_FOUND),
    );
    expect(h.prisma.migrationRun.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r1', createdBy: { agencyId: AGENCY } },
      }),
    );
  });

  it('builds the CSV with a Manager column for clients and an Owner column for others', async () => {
    const h = harness();
    h.prisma.migrationRun.findFirst.mockResolvedValue(run());
    const clients = await h.service.report(owner, 'r1');
    expect(clients.csv).toContain('Why,Manager,Id,Company');
    h.prisma.migrationRun.findFirst.mockResolvedValue(
      run({ entity: 'CANDIDATE' }),
    );
    const cands = await h.service.report(owner, 'r1');
    expect(cands.csv).toContain('Why,Owner,Id,Company');
  });

  it('names the file after the entity and the India day the run was made', async () => {
    const h = harness();
    // 20:00 UTC on 30 Nov is 01:30 IST on 1 Dec.
    h.prisma.migrationRun.findFirst.mockResolvedValue(
      run({ createdAt: new Date('2026-11-30T20:00:00Z') }),
    );
    const out = await h.service.report(owner, 'r1');
    expect(out.fileName).toBe('migration-clients-2026-12-01.csv');
  });

  it('answers a purged run with the kept counts and no row data', async () => {
    const h = harness();
    h.prisma.migrationRun.findFirst.mockResolvedValue(
      run({
        outcomesPurgedAt: new Date('2026-12-02T09:00:00Z'),
        sourceRows: 10,
        createdRows: 6,
        updatedRows: 1,
        skippedRows: 2,
        failedRows: 1,
      }),
    );
    const out = await h.service.report(owner, 'r1');
    expect(out.csv).toContain('Details purged');
    expect(out.csv).toContain(
      '10 source rows, 6 created, 1 updated, 2 skipped, 1 failed',
    );
    expect(out.csv).not.toContain('Deepa');
  });
});

describe('sameNameWarnings limits', () => {
  const pair = (i: number) => [
    { line: i * 2, cells: { externalId: `A${i}`, name: `Name ${i}` } },
    { line: i * 2 + 1, cells: { externalId: `B${i}`, name: `Name ${i}` } },
  ];
  const pairs = (n: number) =>
    Array.from({ length: n }, (_, i) => pair(i + 1)).flat();

  it.each([
    [19, 19],
    [20, 20],
    [21, 20],
    [25, 20],
  ])('with %i pairs gives %i warnings', (n, expected) => {
    expect(sameNameWarnings(pairs(n))).toHaveLength(expected);
  });

  it('is empty for no rows and for rows with no id', () => {
    expect(sameNameWarnings([])).toEqual([]);
    expect(
      sameNameWarnings([
        { line: 2, cells: { externalId: '', name: 'Acme' } },
        { line: 3, cells: { externalId: '', name: 'Acme' } },
      ]),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Edge cases: unmapped optional columns, an unreadable file, update mode with blank cells, a failure inside the row catch.
// ---------------------------------------------------------------------------------------------------------------------

describe('DataMigrationService: edge cases', () => {
  it('rethrows an error that is not an ImportFileError unchanged (preview and run)', async () => {
    const h = harness();
    const boom = new Error('boom');
    const broken = {
      originalname: 'x.csv',
      size: 10,
      get buffer(): Buffer {
        throw boom;
      },
    };
    expect(() =>
      h.service.preview('CLIENT', broken as unknown as ReturnType<typeof file>),
    ).toThrow(boom);
    await expect(
      h.service.run(
        owner,
        broken as unknown as ReturnType<typeof file>,
        clientDto(),
      ),
    ).rejects.toBe(boom);
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
  });

  it('a client with no owner-email column mapped keeps the caller and never looks up people', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto(),
    );
    expect(h.prisma.user.findMany).not.toHaveBeenCalled();
    expect(h.clients.create.mock.calls[0][1].managerId).toBeUndefined();
    expect(result.rows[0]).toMatchObject({ outcome: 'CREATED', person: '' });
  });

  it('a job file with no client column mapped is refused up front, so a row never reaches CLIENT_FIRST without a client cell', async () => {
    const h = harness();
    await expect(
      h.service.run(owner, file('Id,Title\nJ1,Cook'), {
        entity: 'REQUIREMENT',
        mapping: JSON.stringify({ externalId: 'Id', title: 'Title' }),
      }),
    ).rejects.toThrow(
      'Choose a column for id in the old system and for client id in the old system and for job title.',
    );
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
    expect(h.requirements.create).not.toHaveBeenCalled();
  });

  it('a candidate with the job and stage columns unmapped is created with no submission', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Name,Mobile\nK1,Deepa,9876543210'),
      candDto(),
    );
    expect(result.rows[0].outcome).toBe('CREATED');
    expect(h.submissions.create).not.toHaveBeenCalled();
    expect(vi.mocked(moveStage)).not.toHaveBeenCalled();
    expect(h.prisma.candidateConsentEvent.create).not.toHaveBeenCalled();
    // No job id anywhere in the file, so no job-link lookup ran.
    expect(h.prisma.migrationRecord.findMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ entity: 'REQUIREMENT' }),
      }),
    );
  });

  it('update mode skips a job whose location and description cells are blank, with no write', async () => {
    const h = harness({
      REQUIREMENT: [{ externalId: 'J1', recordId: 'r1' }],
      CLIENT: [{ externalId: 'C1', recordId: CLIENT_UUID }],
    });
    h.prisma.requirement.findFirst.mockResolvedValue({
      clientId: CLIENT_UUID,
      location: null,
      description: null,
    });
    const result = await h.service.run(
      owner,
      file('Id,Client,Title,Loc,Desc\nJ1,C1,Cook,,'),
      {
        entity: 'REQUIREMENT',
        updateExisting: true,
        mapping: JSON.stringify({
          externalId: 'Id',
          clientExternalId: 'Client',
          title: 'Title',
          location: 'Loc',
          description: 'Desc',
        }),
      },
    );
    expect(result.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_NOTHING_TO_FILL,
    });
    expect(h.prisma.requirement.updateMany).not.toHaveBeenCalled();
  });

  it('saves the run and rethrows when the row loop itself throws', async () => {
    const logSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const h = harness();
    const boom = new Error('db gone');
    h.clients.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    h.prisma.migrationRecord.count.mockRejectedValueOnce(boom);
    await expect(
      h.service.run(owner, file('Id,Company\nA1,Acme'), clientDto()),
    ).rejects.toBe(boom);
    // The finally block still closes the run with what was recorded so far.
    expect(h.prisma.migrationRun.update).toHaveBeenCalledTimes(1);
    expect(saved(h)).toMatchObject({
      createdRows: 0,
      failedRows: 0,
      outcomes: [],
      finishedAt: expect.any(Date),
    });
    logSpy.mockRestore();
  });
});

describe('DataMigrationService.summary and report (edges)', () => {
  it('an entity with links but no run group reports zero sums and the linked count', async () => {
    const h = harness();
    h.prisma.migrationRun.groupBy.mockResolvedValue([
      {
        entity: 'CLIENT',
        _count: { _all: 1 },
        _sum: { sourceRows: 4, createdRows: 4, skippedRows: 0, failedRows: 0 },
      },
    ]);
    h.prisma.migrationRecord.groupBy.mockResolvedValue([
      { entity: 'CANDIDATE', _count: { _all: 2 } },
    ]);
    const { items } = await h.service.summary(owner);
    expect(items.find((i) => i.entity === 'CANDIDATE')).toEqual({
      entity: 'CANDIDATE',
      runs: 0,
      sourceRows: 0,
      created: 0,
      skipped: 0,
      failed: 0,
      linked: 2,
    });
    expect(items.find((i) => i.entity === 'CLIENT')?.linked).toBe(0);
  });

  it('a group whose sums are null (no rows summed) counts as zero', async () => {
    const h = harness();
    h.prisma.migrationRun.groupBy.mockResolvedValue([
      {
        entity: 'CANDIDATE',
        _count: { _all: 1 },
        _sum: {
          sourceRows: null,
          createdRows: null,
          skippedRows: null,
          failedRows: null,
        },
      },
    ]);
    const { items } = await h.service.summary(owner);
    expect(items.find((i) => i.entity === 'CANDIDATE')).toMatchObject({
      runs: 1,
      sourceRows: 0,
      created: 0,
      skipped: 0,
      failed: 0,
    });
  });

  it('a report of a run with no stored outcomes is the header line only, named by entity and India day', async () => {
    const h = harness();
    h.prisma.migrationRun.findFirst.mockResolvedValue({
      entity: 'CANDIDATE',
      headers: ['Id', 'Name'],
      outcomes: [],
      outcomesPurgedAt: null,
      sourceRows: 0,
      createdRows: 0,
      updatedRows: 0,
      skippedRows: 0,
      failedRows: 0,
      createdAt: new Date('2026-11-30T20:00:00Z'),
    });
    const out = await h.service.report(owner, 'r1');
    expect(out.fileName).toBe('migration-candidates-2026-12-01.csv');
    const lines = out.csv.split(/\r?\n/).filter((line) => line !== '');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe('\ufeffRow,Id in the old system,Result,Why,Id,Name');
  });
});

describe('DataMigrationService.run: saving the run row fails', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => {
    logSpy.mockRestore();
  });

  it('still returns the result and retries with counts only when the detail save fails', async () => {
    const h = harness();
    h.prisma.migrationRun.update.mockRejectedValueOnce(
      new Error('boom secret'),
    );
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto(),
    );
    expect(result).toMatchObject({ runId: 'run1', created: 1 });
    expect(h.prisma.migrationRun.update).toHaveBeenCalledTimes(2);
    const retry = h.prisma.migrationRun.update.mock.calls[1][0];
    expect(retry.where).toEqual({ id: 'run1' });
    expect(retry.data).toMatchObject({ createdRows: 1, failedRows: 0 });
    expect(retry.data.finishedAt).toBeInstanceOf(Date);
    expect(retry.data.outcomes).toBeUndefined();
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(String(logSpy.mock.calls[0][0])).not.toContain('secret');
  });

  it('returns the result when both saves fail', async () => {
    const h = harness();
    h.prisma.migrationRun.update.mockRejectedValue(new Error('down'));
    const result = await h.service.run(
      owner,
      file('Id,Company\nA1,Acme'),
      clientDto(),
    );
    expect(result).toMatchObject({ runId: 'run1', created: 1 });
    expect(h.prisma.migrationRun.update).toHaveBeenCalledTimes(2);
    expect(logSpy).toHaveBeenCalledTimes(2);
  });
});
