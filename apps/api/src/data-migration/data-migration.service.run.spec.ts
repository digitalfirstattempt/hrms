import { BadRequestException, ConflictException } from '@nestjs/common';
import { vi } from 'vitest';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { CandidatesService } from '../candidates/candidates.service.js';
import type { ClientsService } from '../clients/clients.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RequirementsService } from '../requirements/requirements.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import {
  DataMigrationService,
  MIGRATION_ALREADY_IN,
  MIGRATION_CLIENT_FIRST,
  MIGRATION_ID_TOO_LONG,
  MIGRATION_JOB_FIRST,
  MIGRATION_NEEDS_ID,
  MIGRATION_NOT_FOUND,
  MIGRATION_NOTHING_TO_FILL,
  MIGRATION_RECORD_GONE,
  MIGRATION_UPDATE_NO_CANDIDATES,
  NOT_A_MANAGER,
  NOT_AN_OWNER,
} from './data-migration.service.js';

vi.mock('../submissions/stage-move.js', () => ({
  moveStage: vi.fn().mockResolvedValue(undefined),
}));
import { moveStage } from '../submissions/stage-move.js';

const CLIENT_UUID = '11111111-1111-4111-8111-111111111111';
const owner = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  role: 'BOSS',
} as SessionUser;

function build() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(),
    migrationRecord: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    migrationRun: {
      create: vi.fn().mockResolvedValue({ id: 'run1' }),
      update: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    client: {
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    requirement: {
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    candidateConsentEvent: { create: vi.fn() },
  };
  db.$transaction.mockImplementation(
    async (arg: ((tx: typeof db) => unknown) | Promise<unknown>[]) =>
      typeof arg === 'function' ? arg(db) : Promise.all(arg),
  );
  const clients = { create: vi.fn().mockResolvedValue({ id: 'client-1' }) };
  const requirements = { create: vi.fn().mockResolvedValue({ id: 'req-1' }) };
  const candidates = {
    create: vi.fn().mockResolvedValue({ id: 'cand-1' }),
    assertUnique: vi.fn().mockResolvedValue(undefined),
  };
  const submissions = { create: vi.fn().mockResolvedValue({ id: 'sub-1' }) };
  const service = new DataMigrationService(
    db as unknown as PrismaService,
    clients as unknown as ClientsService,
    requirements as unknown as RequirementsService,
    candidates as unknown as CandidatesService,
    submissions as unknown as SubmissionsService,
  );
  return { db, clients, requirements, candidates, submissions, service };
}

const file = (csv: string) => ({
  originalname: 'x.csv',
  size: csv.length,
  buffer: Buffer.from(csv),
});

const CLIENT_MAP = JSON.stringify({
  externalId: 'Id',
  name: 'Company',
  ownerEmail: 'Manager',
  industry: 'Industry',
  city: 'City',
});
const clientDto = (mapping = CLIENT_MAP, extra = {}) =>
  ({ entity: 'CLIENT', mapping, ...extra }) as never;
const CLIENT_HEAD = 'Id,Company,Manager,Industry,City';

describe('DataMigrationService.preview', () => {
  it('needs a file', () => {
    const { service } = build();
    expect(() => service.preview('CLIENT', undefined)).toThrow(
      BadRequestException,
    );
  });

  it('turns an unreadable file into a sentence', () => {
    const { service } = build();
    expect(() => service.preview('CLIENT', file(''))).toThrow(
      BadRequestException,
    );
  });

  it('answers headers, a sample, the row count and a suggested mapping', () => {
    const { service } = build();
    const out = service.preview(
      'CLIENT',
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,Textiles,Pune\nA2,Other,,,`),
    );
    expect(out).toMatchObject({
      entity: 'CLIENT',
      format: 'CSV',
      rowCount: 2,
      headers: ['Id', 'Company', 'Manager', 'Industry', 'City'],
    });
    expect(out.sample[0]).toEqual([
      'A1',
      'Deepa Mills',
      '',
      'Textiles',
      'Pune',
    ]);
    expect(out.suggestedMapping).toMatchObject({ name: 'Company' });
  });
});

describe('DataMigrationService.run: clients', () => {
  it('imports a client through ClientsService with its link, and saves the run', async () => {
    const { db, clients, service } = build();
    const out = await service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,Textiles,Pune`),
      clientDto(),
    );
    expect(out).toMatchObject({
      created: 1,
      failed: 0,
      runId: 'run1',
      validateOnly: false,
    });
    expect(clients.create).toHaveBeenCalledTimes(1);
    expect(db.migrationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity: 'CLIENT',
        externalId: 'A1',
        recordId: 'client-1',
        runId: 'run1',
        agencyId: owner.agencyId,
      }),
    });
    expect(
      (
        db.migrationRun.update.mock.calls[0]![0] as {
          data: { createdRows: number };
        }
      ).data.createdRows,
    ).toBe(1);
  });

  it('a dry run writes nothing and keeps no run', async () => {
    const { db, clients, service } = build();
    const out = await service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,,`),
      clientDto(CLIENT_MAP, { validateOnly: true }),
    );
    expect(out).toMatchObject({ validateOnly: true, runId: null, created: 1 });
    expect(clients.create).not.toHaveBeenCalled();
    expect(db.migrationRun.create).not.toHaveBeenCalled();
  });

  it('names the manager the row resolved to, and refuses an email that matches nobody', async () => {
    const { db, clients, service } = build();
    db.user.findMany.mockResolvedValue([
      { id: 'm1', name: 'Meera', email: 'meera@example.com' },
    ]);
    const out = await service.run(
      owner,
      file(
        `${CLIENT_HEAD}\nA1,Deepa Mills,Meera@Example.com,,\nA2,Other Co,ghost@example.com,,`,
      ),
      clientDto(),
    );
    expect(out.rows[0]).toMatchObject({ outcome: 'CREATED', person: 'Meera' });
    expect(clients.create).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ managerId: 'm1' }),
      expect.anything(),
    );
    expect(out.rows[1]).toMatchObject({
      outcome: 'FAILED',
      reason: NOT_A_MANAGER,
    });
  });

  it('fails a row with no id, an id that is too long and an id repeated in the file', async () => {
    const { service } = build();
    const long = 'x'.repeat(300);
    const out = await service.run(
      owner,
      file(
        `${CLIENT_HEAD}\n,No Id,,,\n${long},Long Id,,,\nA1,First,,,\nA1,Again,,,`,
      ),
      clientDto(),
    );
    expect(out.rows.map((r) => r.outcome)).toEqual([
      'FAILED',
      'FAILED',
      'CREATED',
      'FAILED',
    ]);
    expect(out.rows[0]!.reason).toBe(MIGRATION_NEEDS_ID);
    expect(out.rows[1]!.reason).toBe(MIGRATION_ID_TOO_LONG);
    expect(out.rows[3]!.reason).toMatch(/already on row 4/);
  });

  it('skips an id imported before, and an invalid row reports the DTO sentence', async () => {
    const { db, service } = build();
    db.migrationRecord.findMany.mockResolvedValue([
      { externalId: 'A1', recordId: 'c9' },
    ]);
    const out = await service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,,\nA2,,,,`),
      clientDto(),
    );
    expect(out.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_ALREADY_IN,
    });
    expect(out.rows[1]!.outcome).toBe('FAILED');
    expect(out.rows[1]!.cells).toEqual(['A2', '', '', '', '']);
    expect(out).toMatchObject({ skipped: 1, failed: 1, total: 2 });
  });

  it('reports a refusal from the owning service as the row reason, and keeps going', async () => {
    const { clients, service } = build();
    clients.create
      .mockRejectedValueOnce(
        new ConflictException('A client with this name exists.'),
      )
      .mockResolvedValueOnce({ id: 'client-2' });
    const out = await service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,,\nA2,Other Co,,,`),
      clientDto(),
    );
    expect(out.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: 'A client with this name exists.',
    });
    expect(out.rows[1]!.outcome).toBe('CREATED');
  });

  it('treats a lost race on a linked id as skipped, and any other failure as a generic row failure', async () => {
    const unique = new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2002',
      clientVersion: 't',
    });
    const raced = build();
    raced.clients.create.mockRejectedValue(unique);
    raced.db.migrationRecord.count.mockResolvedValue(1);
    const a = await raced.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,,`),
      clientDto(),
    );
    expect(a.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_ALREADY_IN,
    });

    const unlinked = build();
    unlinked.clients.create.mockRejectedValue(unique);
    const b = await unlinked.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,,`),
      clientDto(),
    );
    expect(b.rows[0]!.outcome).toBe('FAILED');

    const broken = build();
    broken.clients.create.mockRejectedValue(new TypeError('db down'));
    const c = await broken.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,,`),
      clientDto(),
    );
    expect(c.rows[0]!.reason).toMatch(/Could not|try|again|row/i);
    expect(c.failed).toBe(1);
  });

  it('warns when two ids share one client name', async () => {
    const { service } = build();
    const out = await service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,,\nA2,deepa mills,,,`),
      clientDto(CLIENT_MAP, { validateOnly: true }),
    );
    expect(out.warnings).toHaveLength(1);
  });

  it('refuses a mapping that leaves the client name out', async () => {
    const { service } = build();
    await expect(
      service.run(
        owner,
        file(`${CLIENT_HEAD}\nA1,x,,,`),
        clientDto(JSON.stringify({ externalId: 'Id' })),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('saves the run even when something escapes the row loop', async () => {
    const { db, service } = build();
    vi.spyOn(
      service as unknown as { preparer: () => Promise<unknown> },
      'preparer',
    ).mockResolvedValue(async () => {
      throw new RangeError('boom');
    });
    const out = await service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,,`),
      clientDto(),
    );
    expect(out.failed).toBe(1);
    expect(db.migrationRun.update).toHaveBeenCalled();
  });
});

describe('DataMigrationService.run: fill blanks (update mode)', () => {
  function linked(ctx: ReturnType<typeof build>) {
    ctx.db.migrationRecord.findMany.mockResolvedValue([
      { externalId: 'A1', recordId: 'c1' },
    ]);
  }

  it('is refused for candidates', async () => {
    const { service } = build();
    await expect(
      service.run(owner, file('Id,Name,Phone\nK1,Deepa,9876543210'), {
        entity: 'CANDIDATE',
        mapping: JSON.stringify({
          externalId: 'Id',
          name: 'Name',
          phone: 'Phone',
        }),
        updateExisting: true,
      } as never),
    ).rejects.toThrow(MIGRATION_UPDATE_NO_CANDIDATES);
  });

  it('fills only the blank fields of a linked client and never overwrites a value', async () => {
    const ctx = build();
    linked(ctx);
    ctx.db.client.findFirst.mockResolvedValue({
      industry: 'Steel',
      gstin: null,
      address: '',
      city: null,
      state: null,
    });
    const out = await ctx.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,Textiles,Pune`),
      clientDto(CLIENT_MAP, { updateExisting: true }),
    );
    expect(out.rows[0]).toMatchObject({
      outcome: 'UPDATED',
      reason: 'Filled: city.',
    });
    expect(ctx.db.client.updateMany).toHaveBeenCalledTimes(1);
    expect(ctx.db.client.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { city: 'Pune' } }),
    );
  });

  it('only reports in a dry run, and says when nothing is blank or the record is archived', async () => {
    const dry = build();
    linked(dry);
    dry.db.client.findFirst.mockResolvedValue({
      industry: null,
      gstin: null,
      address: null,
      city: null,
      state: null,
    });
    const a = await dry.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,Textiles,Pune`),
      clientDto(CLIENT_MAP, { updateExisting: true, validateOnly: true }),
    );
    expect(a.rows[0]!.reason).toBe('Filled: industry, city.');
    expect(dry.db.client.updateMany).not.toHaveBeenCalled();

    const full = build();
    linked(full);
    full.db.client.findFirst.mockResolvedValue({
      industry: 'x',
      gstin: 'x',
      address: 'x',
      city: 'x',
      state: 'x',
    });
    const b = await full.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,Textiles,Pune`),
      clientDto(CLIENT_MAP, { updateExisting: true }),
    );
    expect(b.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_NOTHING_TO_FILL,
    });

    const gone = build();
    linked(gone);
    gone.db.client.findFirst.mockResolvedValue(null);
    const c = await gone.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,Textiles,Pune`),
      clientDto(CLIENT_MAP, { updateExisting: true }),
    );
    expect(c.rows[0]).toMatchObject({
      outcome: 'SKIPPED',
      reason: MIGRATION_RECORD_GONE,
    });
  });

  it('counts a field a person filled since the read as not filled', async () => {
    const ctx = build();
    linked(ctx);
    ctx.db.client.findFirst.mockResolvedValue({
      industry: null,
      gstin: null,
      address: null,
      city: null,
      state: null,
    });
    ctx.db.client.updateMany.mockResolvedValue({ count: 0 });
    const out = await ctx.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,Textiles,`),
      clientDto(CLIENT_MAP, { updateExisting: true }),
    );
    expect(out.rows[0]!.outcome).toBe('SKIPPED');
  });

  it('fails the row when the new values are invalid, or the write throws', async () => {
    const bad = build();
    linked(bad);
    const a = await bad.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,,,,`),
      clientDto(CLIENT_MAP, { updateExisting: true }),
    );
    expect(a.rows[0]!.outcome).toBe('FAILED');

    const boom = build();
    linked(boom);
    boom.db.client.findFirst.mockRejectedValue(new TypeError('x'));
    const b = await boom.service.run(
      owner,
      file(`${CLIENT_HEAD}\nA1,Deepa Mills,,,`),
      clientDto(CLIENT_MAP, { updateExisting: true }),
    );
    expect(b.rows[0]!.outcome).toBe('FAILED');
  });

  it('fills the location and description of a linked job', async () => {
    const ctx = build();
    ctx.db.migrationRecord.findMany.mockImplementation(
      async (args: { where: { entity: string } }) =>
        args.where.entity === 'CLIENT'
          ? [{ externalId: 'C1', recordId: CLIENT_UUID }]
          : [{ externalId: 'J1', recordId: 'req-1' }],
    );
    ctx.db.requirement.findFirst.mockResolvedValue({
      clientId: CLIENT_UUID,
      location: null,
      description: 'Has text',
    });
    const out = await ctx.service.run(
      owner,
      file('Id,Client,Title,Location,Description\nJ1,C1,Welder,Pune,New text'),
      {
        entity: 'REQUIREMENT',
        mapping: JSON.stringify({
          externalId: 'Id',
          clientExternalId: 'Client',
          title: 'Title',
          location: 'Location',
          description: 'Description',
        }),
        updateExisting: true,
      } as never,
    );
    expect(out.rows[0]).toMatchObject({
      outcome: 'UPDATED',
      reason: 'Filled: location.',
    });
    expect(ctx.db.requirement.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { location: 'Pune' } }),
    );
  });
});

describe('DataMigrationService.run: jobs', () => {
  const REQ_HEAD = 'Id,Client,Title,Openings';
  const REQ_MAP = JSON.stringify({
    externalId: 'Id',
    clientExternalId: 'Client',
    title: 'Title',
    openings: 'Openings',
  });
  const dto = (extra = {}) =>
    ({ entity: 'REQUIREMENT', mapping: REQ_MAP, ...extra }) as never;

  it('needs the client imported first', async () => {
    const { service } = build();
    const out = await service.run(
      owner,
      file(`${REQ_HEAD}\nJ1,C1,Welder,2`),
      dto(),
    );
    expect(out.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: MIGRATION_CLIENT_FIRST,
    });
  });

  it('creates a job under the linked client with the openings as a number', async () => {
    const { db, requirements, service } = build();
    db.migrationRecord.findMany.mockResolvedValue([
      { externalId: 'C1', recordId: CLIENT_UUID },
    ]);
    const out = await service.run(
      owner,
      file(`${REQ_HEAD}\nJ1,C1,Welder,3`),
      dto(),
    );
    expect(out.created).toBe(1);
    expect(requirements.create).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ clientId: CLIENT_UUID, openings: 3 }),
      expect.anything(),
    );
  });

  it('refuses openings that are not a whole number, and in a dry run checks the client is still active', async () => {
    const a = build();
    a.db.migrationRecord.findMany.mockResolvedValue([
      { externalId: 'C1', recordId: CLIENT_UUID },
    ]);
    const bad = await a.service.run(
      owner,
      file(`${REQ_HEAD}\nJ1,C1,Welder,two`),
      dto(),
    );
    expect(bad.rows[0]!.reason).toMatch(/whole number/);

    const dry = build();
    dry.db.migrationRecord.findMany.mockResolvedValue([
      { externalId: 'C1', recordId: CLIENT_UUID },
    ]);
    dry.db.client.findFirst.mockResolvedValue(null);
    const out = await dry.service.run(
      owner,
      file(`${REQ_HEAD}\nJ1,C1,Welder,2`),
      dto({ validateOnly: true }),
    );
    expect(out.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: 'Choose an active client.',
    });
  });
});

describe('DataMigrationService.run: candidates', () => {
  const HEAD = 'Id,Name,Phone,Email,Owner,Job,Stage,Consent';
  const MAP = JSON.stringify({
    externalId: 'Id',
    name: 'Name',
    phone: 'Phone',
    email: 'Email',
    ownerEmail: 'Owner',
    jobExternalId: 'Job',
    stage: 'Stage',
    consent: 'Consent',
  });
  const dto = (extra = {}) =>
    ({
      entity: 'CANDIDATE',
      mapping: MAP,
      consentSource: 'IMPORT_FILE',
      ...extra,
    }) as never;

  it('needs a consent source when the file maps consent', async () => {
    const { service } = build();
    await expect(
      service.run(
        owner,
        file(`${HEAD}\nK1,Deepa,9876543210,,,,,yes`),
        dto({ consentSource: undefined }),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('creates the candidate for the Owner when no owner email is given and records consent', async () => {
    const { db, candidates, service } = build();
    const out = await service.run(
      owner,
      file(`${HEAD}\nK1,Deepa,9876543210,deepa@example.com,,,,yes`),
      dto({ consentSource: 'IMPORT_FILE' }),
    );
    expect(out.created).toBe(1);
    expect(candidates.create).toHaveBeenCalledWith(
      { id: 'u1', agencyId: owner.agencyId },
      expect.anything(),
      expect.anything(),
    );
    expect(db.candidateConsentEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        candidateId: 'cand-1',
        status: 'GRANTED',
        recordedById: 'u1',
      }),
    });
  });

  it('gives the candidate to a named recruiter and refuses an unknown owner email', async () => {
    const { db, candidates, service } = build();
    db.user.findMany.mockResolvedValue([
      { id: 'r1', name: 'Ravi', email: 'ravi@example.com' },
    ]);
    const out = await service.run(
      owner,
      file(
        `${HEAD}\nK1,Deepa,9876543210,,ravi@example.com,,,\nK2,Meera,9876543211,,ghost@example.com,,,`,
      ),
      dto(),
    );
    expect(out.rows[0]).toMatchObject({ outcome: 'CREATED', person: 'Ravi' });
    expect(candidates.create).toHaveBeenCalledWith(
      { id: 'r1', agencyId: owner.agencyId },
      expect.anything(),
      expect.anything(),
    );
    expect(out.rows[1]).toMatchObject({
      outcome: 'FAILED',
      reason: NOT_AN_OWNER,
    });
  });

  it('refuses a stage with no job, an unknown stage, Joined, and a job not imported yet', async () => {
    const { service } = build();
    const out = await service.run(
      owner,
      file(
        `${HEAD}\nK1,Deepa,9876543210,,,,Screening,\nK2,Meera,9876543211,,,J9,Nonsense,\nK3,Asha,9876543212,,,J9,Joined,\nK4,Rita,9876543213,,,J9,,`,
      ),
      dto(),
    );
    expect(out.rows[0]!.reason).toMatch(/needs a job id/);
    expect(out.rows[1]!.reason).toMatch(/not one of Interested/);
    expect(out.rows[2]!.reason).toMatch(/Joined needs a joining date/);
    expect(out.rows[3]!.reason).toBe(MIGRATION_JOB_FIRST);
  });

  it('adds the candidate to the job and moves them to the stage as history', async () => {
    const { db, submissions, service } = build();
    db.migrationRecord.findMany.mockResolvedValue([
      { externalId: 'J1', recordId: 'req-1' },
    ]);
    const out = await service.run(
      owner,
      file(
        `${HEAD}\nK1,Deepa,9876543210,,,J1,CV submitted,\nK2,Meera,9876543211,,,J1,,`,
      ),
      dto(),
    );
    expect(out.created).toBe(2);
    expect(submissions.create).toHaveBeenCalledWith(
      owner,
      { candidateId: 'cand-1', requirementId: 'req-1' },
      expect.anything(),
    );
    expect(moveStage).toHaveBeenCalledTimes(1);
    expect(moveStage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        from: 'INTERESTED',
        to: 'CV_SUBMITTED',
        changedById: 'u1',
      }),
    );
  });

  it('refuses a phone or email repeated inside the file', async () => {
    const { service } = build();
    const out = await service.run(
      owner,
      file(
        `${HEAD}\nK1,Deepa,9876543210,d@example.com,,,,\nK2,Meera,9876543210,,,,,\nK3,Asha,9876543212,d@example.com,,,,`,
      ),
      dto(),
    );
    expect(out.rows[1]!.reason).toMatch(/phone number is already on row 2/);
    expect(out.rows[2]!.reason).toMatch(/email is already on row 2/);
  });

  it('in a dry run checks uniqueness and that the job is open and approved', async () => {
    const make = (job: Record<string, unknown> | null) => {
      const ctx = build();
      ctx.db.migrationRecord.findMany.mockResolvedValue([
        { externalId: 'J1', recordId: 'req-1' },
      ]);
      ctx.db.requirement.findFirst.mockResolvedValue(job);
      return ctx;
    };
    const row = `${HEAD}\nK1,Deepa,9876543210,,,J1,,`;
    const missing = make(null);
    const a = await missing.service.run(
      owner,
      file(row),
      dto({ validateOnly: true }),
    );
    expect(missing.candidates.assertUnique).toHaveBeenCalled();
    expect(a.rows[0]!.outcome).toBe('FAILED');
    const closed = make({ status: 'CLOSED', approvalStatus: 'APPROVED' });
    const b = await closed.service.run(
      owner,
      file(row),
      dto({ validateOnly: true }),
    );
    expect(b.rows[0]!.outcome).toBe('FAILED');
    const unapproved = make({ status: 'OPEN', approvalStatus: 'PENDING' });
    const c = await unapproved.service.run(
      owner,
      file(row),
      dto({ validateOnly: true }),
    );
    expect(c.rows[0]!.outcome).toBe('FAILED');
    const ok = make({ status: 'OPEN', approvalStatus: 'APPROVED' });
    const d = await ok.service.run(
      owner,
      file(row),
      dto({ validateOnly: true }),
    );
    expect(d.rows[0]!.outcome).toBe('CREATED');
  });
});

describe('DataMigrationService.runs, summary and report', () => {
  it('lists the agency runs with the names each import gave records to', async () => {
    const { db, service } = build();
    db.migrationRun.findMany.mockResolvedValue([
      {
        id: 'r1',
        entity: 'CLIENT',
        fileName: 'x.csv',
        sourceRows: 3,
        createdRows: 2,
        updatedRows: 0,
        skippedRows: 0,
        failedRows: 0,
        createdAt: new Date('2026-11-13T00:00:00Z'),
        outcomesPurgedAt: null,
        createdBy: { name: 'Deepa' },
        undoneAt: null,
        undoneReason: null,
        undoneRows: null,
        undoneBy: null,
      },
    ]);
    db.migrationRun.count.mockResolvedValue(1);
    db.$queryRaw.mockResolvedValue([{ id: 'r1', people: ['Meera'] }]);
    const page = await service.runs(owner, {
      page: 1,
      pageSize: 10,
      entity: 'CLIENT',
    } as never);
    expect(page.items[0]).toMatchObject({
      people: ['Meera'],
      incomplete: true,
    });
    expect(db.migrationRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { createdBy: { agencyId: owner.agencyId }, entity: 'CLIENT' },
      }),
    );
  });

  it('summarises every kind, including one never imported', async () => {
    const { db, service } = build();
    db.migrationRun.groupBy.mockResolvedValue([
      {
        entity: 'CLIENT',
        _count: { _all: 2 },
        _sum: { sourceRows: 10, createdRows: 7, skippedRows: 2, failedRows: 1 },
      },
    ]);
    db.migrationRecord.groupBy.mockResolvedValue([
      { entity: 'CLIENT', _count: { _all: 7 } },
    ]);
    const { items } = await service.summary(owner);
    expect(items.find((i) => i.entity === 'CLIENT')).toMatchObject({
      runs: 2,
      sourceRows: 10,
      created: 7,
      linked: 7,
    });
    expect(items.find((i) => i.entity === 'CANDIDATE')).toMatchObject({
      runs: 0,
      sourceRows: 0,
      linked: 0,
    });
  });

  it('is 404 for a run of another agency', async () => {
    const { db, service } = build();
    db.migrationRun.findFirst.mockResolvedValue(null);
    await expect(service.report(owner, 'x')).rejects.toThrow(
      MIGRATION_NOT_FOUND,
    );
  });

  it('writes the reconciliation CSV, or the counts-only one once details were purged', async () => {
    const base = {
      entity: 'CLIENT',
      headers: ['Id', 'Company'],
      outcomes: [
        {
          row: 2,
          externalId: 'A1',
          outcome: 'CREATED',
          reason: '',
          person: '',
          cells: [],
        },
      ],
      sourceRows: 1,
      createdRows: 1,
      updatedRows: 0,
      skippedRows: 0,
      failedRows: 0,
      createdAt: new Date('2026-11-13T05:00:00Z'),
    };
    const live = build();
    live.db.migrationRun.findFirst.mockResolvedValue({
      ...base,
      outcomesPurgedAt: null,
    });
    const a = await live.service.report(owner, 'r1');
    expect(a.fileName).toBe('migration-clients-2026-11-13.csv');
    expect(a.csv).toContain('A1');

    const purged = build();
    purged.db.migrationRun.findFirst.mockResolvedValue({
      ...base,
      outcomesPurgedAt: new Date('2026-12-01T00:00:00Z'),
    });
    const b = await purged.service.report(owner, 'r1');
    expect(b.csv).not.toContain('A1,');
  });
});
