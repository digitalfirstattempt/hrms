import { vi } from 'vitest';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { CandidatesService } from '../candidates/candidates.service.js';
import type { ClientsService } from '../clients/clients.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RequirementsService } from '../requirements/requirements.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import {
  DataMigrationService,
  MASKED,
  sameNameWarnings,
} from './data-migration.service.js';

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
