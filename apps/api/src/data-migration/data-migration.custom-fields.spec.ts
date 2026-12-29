import { Logger } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { IMPORT_BAD_MAPPING } from '../candidate-import/import-mapping.js';
import type { CandidatesService } from '../candidates/candidates.service.js';
import type { ClientsService } from '../clients/clients.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RequirementsService } from '../requirements/requirements.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import {
  DataMigrationService,
  MASKED,
  MIGRATION_ALREADY_IN,
  MIGRATION_NOTHING_TO_FILL,
} from './data-migration.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const CLIENT = '3f2b8a52-6f5e-4c61-9d7a-0c1f6f0a1b2c';
const JOB = '4f2b8a52-6f5e-4c61-9d7a-0c1f6f0a1b2c';
const owner = { agencyId: AGENCY, id: 'u1', role: 'BOSS' } as SessionUser;

const DEFS = [
  { id: 'f-region', label: 'Region', type: 'TEXT', options: [] },
  { id: 'f-size', label: 'Team size', type: 'NUMBER', options: [] },
  { id: 'f-tier', label: 'Tier', type: 'SELECT', options: ['Gold', 'Silver'] },
  { id: 'f-vip', label: 'VIP', type: 'BOOLEAN', options: [] },
  { id: 'f-zones', label: 'Zones', type: 'MULTISELECT', options: ['N', 'S'] },
].map((d) => ({ ...d, required: true }));

function harness(links: Record<string, [string, string][]> = {}) {
  const prisma = {
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
    customField: { findMany: vi.fn().mockResolvedValue(DEFS) },
    migrationRecord: {
      findMany: vi.fn(({ where }: { where: { entity: string } }) =>
        Promise.resolve(
          (links[where.entity] ?? []).map(([externalId, recordId]) => ({
            externalId,
            recordId,
          })),
        ),
      ),
      create: vi.fn().mockResolvedValue({}),
    },
    migrationRun: {
      create: vi.fn().mockResolvedValue({ id: 'run1' }),
      update: vi.fn().mockResolvedValue({}),
    },
    client: {
      findFirst: vi.fn().mockResolvedValue({ city: 'Pune' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({ id: CLIENT }),
    },
    requirement: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ clientId: CLIENT, location: 'Pune' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({
        status: 'OPEN',
        openings: 2,
        priority: 'HIGH',
        feePaise: 0,
        replacementDays: null,
      }),
    },
    requirementChange: { create: vi.fn().mockResolvedValue({}) },
    $queryRaw: vi.fn().mockResolvedValue([{ customFields: {} }]),
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) =>
    run(prisma),
  );
  const clients = { create: vi.fn().mockResolvedValue({ id: 'c' }) };
  const requirements = { create: vi.fn().mockResolvedValue({ id: 'r' }) };
  const candidates = {
    create: vi.fn().mockResolvedValue({ id: 'k' }),
    assertUnique: vi.fn().mockResolvedValue(undefined),
  };
  const service = new DataMigrationService(
    prisma as unknown as PrismaService,
    clients as unknown as ClientsService,
    requirements as unknown as RequirementsService,
    candidates as unknown as CandidatesService,
    {} as SubmissionsService,
  );
  return { service, prisma, clients, requirements, candidates };
}

const file = (csv: string) => ({
  originalname: 'x.csv',
  size: csv.length,
  buffer: Buffer.from(csv),
});
const dto = (
  custom: Record<string, string> | undefined,
  over: Record<string, unknown> = {},
) => ({
  entity: 'CLIENT' as const,
  mapping: JSON.stringify({ externalId: 'Id', name: 'Company' }),
  ...(custom && { customMapping: JSON.stringify(custom) }),
  ...over,
});

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

// T-2428, D-950: the migration maps columns to the live custom fields of the file's record kind.
describe('DataMigrationService custom fields', () => {
  it('turns each cell into its field type and creates the client with the values', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company,A,B,C,D,E\nA1,Deepa Ltd, West ,40,Gold,yes,N; S'),
      dto({
        'f-region': 'A',
        'f-size': 'B',
        'f-tier': 'C',
        'f-vip': 'D',
        'f-zones': 'E',
      }),
    );
    expect(result).toMatchObject({ created: 1, failed: 0 });
    expect(h.clients.create.mock.calls[0][1]).toMatchObject({
      name: 'Deepa Ltd',
      customFields: {
        'f-region': 'West',
        'f-size': 40,
        'f-tier': 'Gold',
        'f-vip': true,
        'f-zones': ['N', 'S'],
      },
    });
  });

  it('a wrong value fails only its row, with the field in the reason', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company,Size\nA1,Deepa Ltd,many\nA2,Deepa Two,12'),
      dto({ 'f-size': 'Size' }),
    );
    expect(result).toMatchObject({ created: 1, failed: 1 });
    expect(result.rows[0]).toMatchObject({
      outcome: 'FAILED',
      reason: 'Enter a number for Team size.',
      cells: ['A1', 'Deepa Ltd', 'many'],
    });
    expect(h.clients.create).toHaveBeenCalledOnce();
  });

  it('an empty cell leaves the field unset, even a required one, and never fails the row', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company,Region\nA1,Deepa Ltd,'),
      dto({ 'f-region': 'Region' }),
    );
    expect(result.created).toBe(1);
    expect(h.clients.create.mock.calls[0][1].customFields).toBeUndefined();
  });

  it('the stored run hides every custom cell; the answer to the Owner shows it', async () => {
    const h = harness();
    await h.service.run(
      owner,
      file('Id,Company,Size\nA1,Deepa Ltd,many'),
      dto({ 'f-size': 'Size' }),
    );
    const { outcomes } = h.prisma.migrationRun.update.mock.calls[0][0].data;
    expect(outcomes[0].cells).toEqual(['A1', 'Deepa Ltd', MASKED]);
  });

  it('a dry run checks the values and writes nothing', async () => {
    const h = harness();
    const result = await h.service.run(
      owner,
      file('Id,Company,Tier\nA1,Deepa Ltd,Bronze\nA2,Deepa Two,Gold'),
      dto({ 'f-tier': 'Tier' }, { validateOnly: true }),
    );
    expect(result).toMatchObject({ created: 1, failed: 1, runId: null });
    expect(h.clients.create).not.toHaveBeenCalled();
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
  });

  it('an id that is archived, hidden, foreign or of another kind is a 400 before a run is made', async () => {
    const h = harness();
    await expect(
      h.service.run(
        owner,
        file('Id,Company,Region\nA1,Deepa Ltd,West'),
        dto({ gone: 'Region' }),
      ),
    ).rejects.toThrow(IMPORT_BAD_MAPPING);
    expect(h.prisma.migrationRun.create).not.toHaveBeenCalled();
  });

  it('a column already used by a standard field is a 400', async () => {
    const h = harness();
    await expect(
      h.service.run(
        owner,
        file('Id,Company\nA1,Deepa Ltd'),
        dto({ 'f-region': 'Company' }),
      ),
    ).rejects.toThrow('The column "Company" is chosen for more than one field');
  });

  it('reads only the live fields of the agency and the kind of the file', async () => {
    const h = harness();
    await h.service.run(
      owner,
      file('Id,Company,Region\nA1,Deepa Ltd,West'),
      dto({ 'f-region': 'Region' }),
    );
    expect(h.prisma.customField.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      entity: 'CLIENT',
      archivedAt: null,
    });
  });

  it('leaves out the fields hidden from a role that is not the Owner', async () => {
    const h = harness();
    await h.service.run(
      { ...owner, role: 'MANAGER' },
      file('Id,Company,Region\nA1,Deepa Ltd,West'),
      dto({ 'f-region': 'Region' }),
    );
    expect(h.prisma.customField.findMany.mock.calls[0][0].where.NOT).toEqual({
      hiddenFromRoles: { has: 'MANAGER' },
    });
  });

  it('reads no definitions without a custom mapping', async () => {
    const h = harness();
    await h.service.run(
      owner,
      file('Id,Company\nA1,Deepa Ltd'),
      dto(undefined),
    );
    expect(h.prisma.customField.findMany).not.toHaveBeenCalled();
  });

  it('jobs and candidates take their own fields too', async () => {
    const h = harness({ CLIENT: [['C1', CLIENT]] });
    await h.service.run(owner, file('Id,Client,Title,Region\nJ1,C1,Dev,West'), {
      entity: 'REQUIREMENT',
      mapping: JSON.stringify({
        externalId: 'Id',
        clientExternalId: 'Client',
        title: 'Title',
      }),
      customMapping: JSON.stringify({ 'f-region': 'Region' }),
    });
    expect(h.requirements.create.mock.calls[0][1].customFields).toEqual({
      'f-region': 'West',
    });
    await h.service.run(
      owner,
      file('Id,Name,Mobile,Region\nK1,Deepa,9876543210,West'),
      {
        entity: 'CANDIDATE',
        mapping: JSON.stringify({
          externalId: 'Id',
          name: 'Name',
          phone: 'Mobile',
        }),
        customMapping: JSON.stringify({ 'f-region': 'Region' }),
      },
    );
    expect(h.candidates.create.mock.calls[0][1].customFields).toEqual({
      'f-region': 'West',
    });
  });

  describe('rows imported before', () => {
    const linked = { CLIENT: [['A1', CLIENT]] as [string, string][] };
    const csv = file('Id,Company,Region,Tier\nA1,Deepa Ltd,West,Gold');
    const both = { 'f-region': 'Region', 'f-tier': 'Tier' };

    it('are skipped before their values are checked when update mode is off', async () => {
      const h = harness(linked);
      const result = await h.service.run(
        owner,
        file('Id,Company,Size\nA1,Deepa Ltd,many'),
        dto({ 'f-size': 'Size' }),
      );
      expect(result.rows[0].reason).toBe(MIGRATION_ALREADY_IN);
    });

    it('update mode fills only the fields with no value, under a lock, and keeps the rest', async () => {
      const h = harness(linked);
      h.prisma.$queryRaw.mockResolvedValue([
        { customFields: { 'f-tier': 'Silver', 'f-old': 'kept' } },
      ]);
      const result = await h.service.run(
        owner,
        csv,
        dto(both, { updateExisting: true }),
      );
      expect(result.rows[0]).toMatchObject({
        outcome: 'UPDATED',
        reason: 'Filled: Region.',
      });
      expect(h.prisma.client.update.mock.calls[0][0]).toMatchObject({
        where: { id: CLIENT },
        data: {
          customFields: {
            'f-tier': 'Silver',
            'f-old': 'kept',
            'f-region': 'West',
          },
        },
      });
      const [sql, ...values] = h.prisma.$queryRaw.mock.calls[0];
      expect(sql.join('?')).toContain('FOR UPDATE');
      expect(values).toEqual([CLIENT, AGENCY]);
    });

    it('a dry run of update mode names the fields and writes nothing', async () => {
      const h = harness(linked);
      const result = await h.service.run(
        owner,
        csv,
        dto(both, { updateExisting: true, validateOnly: true }),
      );
      expect(result.rows[0].reason).toBe('Filled: Region, Tier.');
      expect(h.prisma.client.update).not.toHaveBeenCalled();
    });

    it.each([
      [
        'every field has a value',
        [{ customFields: { 'f-region': 'E', 'f-tier': 'Gold' } }],
      ],
      ['the record went away before the lock', []],
    ])('nothing is filled when %s', async (_n, locked) => {
      const h = harness(linked);
      h.prisma.$queryRaw.mockResolvedValue(locked);
      const result = await h.service.run(
        owner,
        csv,
        dto(both, { updateExisting: true }),
      );
      expect(result.rows[0]).toMatchObject({
        outcome: 'SKIPPED',
        reason: MIGRATION_NOTHING_TO_FILL,
      });
      expect(h.prisma.client.update).not.toHaveBeenCalled();
    });

    it('a wrong value fails the row and fills nothing', async () => {
      const h = harness(linked);
      const result = await h.service.run(
        owner,
        file('Id,Company,Size\nA1,Deepa Ltd,many'),
        dto({ 'f-size': 'Size' }, { updateExisting: true }),
      );
      expect(result.failed).toBe(1);
      expect(h.prisma.client.updateMany).not.toHaveBeenCalled();
    });

    it('a job logs the ids it filled, never a value, and is locked through its client', async () => {
      const h = harness({ REQUIREMENT: [['J1', JOB]] });
      const result = await h.service.run(
        owner,
        file('Id,Client,Title,Region\nJ1,C1,Dev,West'),
        {
          entity: 'REQUIREMENT',
          mapping: JSON.stringify({
            externalId: 'Id',
            clientExternalId: 'Client',
            title: 'Title',
          }),
          customMapping: JSON.stringify({ 'f-region': 'Region' }),
          updateExisting: true,
        },
      );
      expect(result.rows[0].reason).toBe('Filled: Region.');
      const change = h.prisma.requirementChange.create.mock.calls[0][0].data;
      expect(change).toMatchObject({
        requirementId: JOB,
        fromStatus: 'OPEN',
        toStatus: 'OPEN',
        customFieldIds: ['f-region'],
        changedById: 'u1',
      });
      expect(JSON.stringify(change)).not.toContain('West');
      const [sql, ...values] = h.prisma.$queryRaw.mock.calls[0];
      expect(sql.join('?')).toContain('c."agencyId"');
      expect(values).toEqual([JOB, AGENCY]);
    });
  });
});
