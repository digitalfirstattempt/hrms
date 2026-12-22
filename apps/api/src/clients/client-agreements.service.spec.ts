import type { ReadStream } from 'node:fs';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import {
  agreementClientScope,
  clientAgreementScope,
} from '../common/data-scope.js';
import { deployedOn } from '../common/deployed-on.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AGREEMENT_MAX_BYTES } from '../vendors/agreement-file.js';
import { writeCommercialEdits } from './client-commercial-edits.js';
import {
  agreementTerms,
  agreementSelect,
  ClientAgreementsService,
} from './client-agreements.service.js';
import type { CreateClientAgreementDto } from './dto/create-client-agreement.dto.js';

vi.mock('./lock-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lock-client.js')>()),
  lockClient: vi.fn(),
}));
vi.mock('./client-commercial-edits.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client-commercial-edits.js')>()),
  writeCommercialEdits: vi.fn(),
}));
vi.mock('../common/sensitive-read.js', () => ({
  recordSensitiveRead: vi.fn(),
}));

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const AGR = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const caller = (role: 'BOSS' | 'MANAGER' | 'TL' | 'ACCOUNTS') => ({
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role,
  reportsToId: '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d',
  agencyId: BOOTSTRAP_AGENCY_ID,
});
const OWNER = caller('BOSS');
const MANAGER = caller('MANAGER');
const TL = caller('TL');

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const none = {
  serviceType: null,
  commercialModel: null,
  feePaise: null,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
};

const agRow = (over: Record<string, unknown> = {}) => ({
  id: AGR,
  clientId: CLIENT,
  kind: 'MSA',
  title: 'Master agreement',
  status: 'ACTIVE',
  effectiveOn: day('2026-04-01'),
  expiresOn: day('2027-03-31'),
  renewalStatus: null,
  committedHeadcount: null,
  serviceType: 'RECRUITMENT',
  commercialModel: 'FLAT',
  feePaise: 500000,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  archivedAt: null,
  _count: { versions: 0, deployments: 0 },
  versions: [],
  ...over,
});

const pdf = (over: Record<string, unknown> = {}) => ({
  originalname: 'msa.pdf',
  size: 2048,
  buffer: Buffer.from('%PDF-1.4 body'),
  ...over,
});

function setup() {
  const db = {
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    clientAgreement: {
      findFirst: vi.fn().mockResolvedValue(agRow()),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(agRow()),
      update: vi.fn().mockResolvedValue(agRow()),
    },
    clientAgreementVersion: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({ _max: { version: null } }),
      create: vi.fn().mockResolvedValue({
        id: 'v1',
        version: 1,
        fileName: 'msa.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
        uploadedAt: new Date('2026-12-06T10:00:00Z'),
        uploadedBy: { id: OWNER.id, name: 'Deepa' },
      }),
      findUnique: vi.fn(),
    },
    $transaction: vi.fn((fn: unknown) =>
      typeof fn === 'function'
        ? (fn as (tx: unknown) => unknown)(db)
        : Promise.all(fn as unknown[]),
    ),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue('key-1.pdf'),
    write: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  const settings = { get: vi.fn().mockResolvedValue(30) };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const service = new ClientAgreementsService(
    db as unknown as PrismaService,
    storage as unknown as FileStorageService,
    settings as unknown as AppSettingsService,
    limits as unknown as LimitsService,
  );
  return { db, storage, settings, limits, service };
}

const q = (over: Record<string, unknown> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('agreementSelect (PE-7, D-22508b)', () => {
  it('counts the people deployed on the India day, not every active deployment', () => {
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z')); // 6 Dec 01:30 IST
    expect(agreementSelect()._count.select.deployments).toEqual({
      where: deployedOn('2026-12-06'),
    });
  });
});

describe('agreementTerms', () => {
  it('rejects the BOTH service type and slab or milestone models', () => {
    expect(() => agreementTerms({ ...none, serviceType: 'BOTH' })).toThrow(
      'An agreement covers one service. Choose recruitment or payroll staffing.',
    );
    for (const commercialModel of ['SLAB', 'MILESTONE'] as const) {
      expect(() => agreementTerms({ ...none, commercialModel })).toThrow(
        'Slab and milestone fees stay on the client. Choose another fee model.',
      );
    }
  });

  it('with no fee model refuses any fee figure, zero included', () => {
    expect(() => agreementTerms({ ...none, feePaise: 0 })).toThrow(
      'Choose a fee model for these fee terms.',
    );
    for (const key of ['feeBasisPoints', 'minFeePaise'] as const) {
      expect(() => agreementTerms({ ...none, [key]: 1 })).toThrow(
        BadRequestException,
      );
    }
    expect(() => agreementTerms({ ...none, feeBase: 'GROSS_PAY' })).toThrow(
      BadRequestException,
    );
  });

  it('reports the service-type and the terms problems', () => {
    expect(() =>
      agreementTerms({
        ...none,
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'FLAT',
        feePaise: 100,
      }),
    ).toThrow(
      'Flat and percentage of CTC fees belong to a recruitment agreement.',
    );
    expect(() =>
      agreementTerms({
        ...none,
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'PER_HEAD',
        feePaise: 0,
      }),
    ).toThrow('Set the monthly fee per head above zero.');
  });
});

describe('ClientAgreementsService.list', () => {
  it('is a 404 for a client out of scope', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.list(MANAGER, CLIENT, q())).rejects.toThrow(
      'This client was not found.',
    );
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, agreementClientScope(MANAGER), {}] },
      select: { id: true },
    });
    expect(db.clientAgreement.findMany).not.toHaveBeenCalled();
  });

  it('hides archived agreements by default and adds each filter only when given', async () => {
    const { db, service } = setup();
    await service.list(OWNER, CLIENT, q());
    expect(db.clientAgreement.findMany.mock.calls[0][0].where).toEqual({
      AND: [
        clientAgreementScope(OWNER),
        { clientId: CLIENT },
        { archivedAt: null },
      ],
    });
    await service.list(
      OWNER,
      CLIENT,
      q({ archived: true, kind: 'MSA', status: 'ACTIVE', q: 'master' }),
    );
    expect(db.clientAgreement.findMany.mock.calls[1][0].where).toEqual({
      AND: [
        clientAgreementScope(OWNER),
        { clientId: CLIENT },
        { kind: 'MSA' },
        { status: 'ACTIVE' },
        { title: { contains: 'master', mode: 'insensitive' } },
      ],
    });
    expect(db.clientAgreement.count).toHaveBeenLastCalledWith({
      where: db.clientAgreement.findMany.mock.calls[1][0].where,
    });
  });

  it('hides the fee terms from a TL but keeps the dates', async () => {
    const { db, service } = setup();
    db.clientAgreement.findMany.mockResolvedValue([agRow()]);
    const { items } = await service.list(TL, CLIENT, q());
    expect(items[0]).toMatchObject({
      commercialModel: null,
      feePaise: null,
      feeBasisPoints: null,
      minFeePaise: null,
      feeBase: null,
      effectiveOn: '2026-04-01',
      expiresOn: '2027-03-31',
    });
  });

  it('shows the terms to the Owner, with the deployed count and shortfall', async () => {
    const { db, service } = setup();
    db.clientAgreement.findMany.mockResolvedValue([
      agRow({
        committedHeadcount: 10,
        _count: { versions: 2, deployments: 7 },
      }),
      agRow({
        id: 'b',
        committedHeadcount: 10,
        _count: { versions: 0, deployments: 12 },
      }),
      agRow({
        id: 'c',
        archivedAt: new Date('2026-12-01T00:00:00Z'),
        versions: [
          {
            id: 'v',
            version: 2,
            fileName: 'a.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 5,
            uploadedAt: new Date('2026-11-01T05:00:00Z'),
            uploadedBy: { id: 'u', name: 'Deepa' },
          },
        ],
      }),
    ]);
    const { items } = await service.list(OWNER, CLIENT, q());
    expect(items[0]).toMatchObject({
      feePaise: 500000,
      deployedHeadcount: 7,
      underCommitmentBy: 3,
      versionCount: 2,
      currentVersion: null,
      archivedAt: null,
    });
    expect(items[1].underCommitmentBy).toBeNull();
    expect(items[2].currentVersion?.uploadedAt).toBe(
      '2026-11-01T05:00:00.000Z',
    );
    expect(items[2].archivedAt).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('ClientAgreementsService.create', () => {
  const dto = (over: Partial<CreateClientAgreementDto> = {}) =>
    ({
      kind: 'MSA',
      title: 'Master agreement',
      effectiveOn: '2027-04-01',
      ...over,
    }) as CreateClientAgreementDto;

  it('rejects an expiry before the effective date, and accepts the same day or none', async () => {
    const { db, service } = setup();
    await expect(
      service.create(OWNER, CLIENT, dto({ expiresOn: '2027-03-31' })),
    ).rejects.toThrow('The expiry date cannot be before the effective date.');
    expect(db.client.findFirst).not.toHaveBeenCalled();
    await service.create(OWNER, CLIENT, dto({ expiresOn: '2027-04-01' }));
    await service.create(OWNER, CLIENT, dto());
    expect(
      db.clientAgreement.create.mock.calls[1][0].data.expiresOn,
    ).toBeNull();
  });

  it('validates the terms before the client is read', async () => {
    const { db, service } = setup();
    await expect(
      service.create(
        OWNER,
        CLIENT,
        dto({ commercialModel: 'FLAT', feePaise: 100 }),
      ),
    ).rejects.toThrow(
      'Choose the service type of this agreement before its fee terms.',
    );
    expect(db.client.findFirst).not.toHaveBeenCalled();
  });

  it('is a 404 for an archived or out-of-scope client and writes nothing', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.create(MANAGER, CLIENT, dto())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: CLIENT },
          agreementClientScope(MANAGER),
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('re-checks scope under the lock and writes nothing if the client moved', async () => {
    const { db, service } = setup();
    db.client.findFirst
      .mockResolvedValueOnce({ id: CLIENT })
      .mockResolvedValueOnce(null);
    await expect(service.create(MANAGER, CLIENT, dto())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(writeCommercialEdits).not.toHaveBeenCalled();
    expect(db.clientAgreement.create).not.toHaveBeenCalled();
  });

  it('writes the edit rows against no terms and the agreement with the terms', async () => {
    const { db, service } = setup();
    await service.create(
      OWNER,
      CLIENT,
      dto({
        serviceType: 'RECRUITMENT',
        commercialModel: 'FLAT',
        feePaise: 600000,
        status: 'ACTIVE',
        expiresOn: '2027-12-31',
      }),
    );
    expect(writeCommercialEdits).toHaveBeenCalledWith(db, {
      clientId: CLIENT,
      rows: [
        {
          field: 'agreement.serviceType',
          fromValue: null,
          toValue: 'RECRUITMENT',
        },
        {
          field: 'agreement.commercialModel',
          fromValue: null,
          toValue: 'FLAT',
        },
        { field: 'agreement.feePaise', fromValue: null, toValue: '600000' },
      ],
      reason: 'Agreement: Master agreement',
      changedById: OWNER.id,
    });
    expect(db.clientAgreement.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        kind: 'MSA',
        title: 'Master agreement',
        status: 'ACTIVE',
        effectiveOn: day('2027-04-01'),
        expiresOn: day('2027-12-31'),
        committedHeadcount: null,
        serviceType: 'RECRUITMENT',
        commercialModel: 'FLAT',
        feePaise: 600000,
        feeBasisPoints: null,
        minFeePaise: null,
        feeBase: null,
      },
      select: expect.any(Object),
    });
  });
});

describe('ClientAgreementsService.update', () => {
  const current = (over: Record<string, unknown> = {}) => ({
    title: 'Master agreement',
    serviceType: 'RECRUITMENT',
    commercialModel: 'FLAT',
    feePaise: 500000,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    status: 'ACTIVE',
    effectiveOn: day('2027-04-01'),
    expiresOn: day('2027-12-31'),
    renewalStatus: null,
    ...over,
  });

  it('is a 404 when the agreement or its client is archived or out of scope', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(service.update(OWNER, CLIENT, AGR, {})).rejects.toThrow(
      'This agreement was not found.',
    );
    expect(db.clientAgreement.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: AGR, clientId: CLIENT, archivedAt: null },
          { client: { archivedAt: null } },
          clientAgreementScope(OWNER),
        ],
      },
      select: expect.any(Object),
    });
    expect(db.clientAgreement.update).not.toHaveBeenCalled();
  });

  it('keeps unsent fields, and clears a field sent as null', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(current());
    await service.update(OWNER, CLIENT, AGR, { expiresOn: null });
    const data = db.clientAgreement.update.mock.calls[0][0].data;
    expect(data).toMatchObject({
      expiresOn: null,
      effectiveOn: day('2027-04-01'),
      feePaise: 500000,
      commercialModel: 'FLAT',
      serviceType: 'RECRUITMENT',
    });
    expect(writeCommercialEdits).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        rows: [],
        reason: 'Agreement: Master agreement',
      }),
    );
  });

  it('clears the model with null while the fee figures are kept, and refuses that', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(current());
    await expect(
      service.update(OWNER, CLIENT, AGR, { commercialModel: null }),
    ).rejects.toThrow('Choose a fee model for these fee terms.');
    expect(db.clientAgreement.update).not.toHaveBeenCalled();
  });

  it('checks the dates against the stored other one', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(current());
    await expect(
      service.update(OWNER, CLIENT, AGR, { expiresOn: '2027-03-01' }),
    ).rejects.toThrow('The expiry date cannot be before the effective date.');
    await expect(
      service.update(OWNER, CLIENT, AGR, { effectiveOn: '2028-01-01' }),
    ).rejects.toThrow('The expiry date cannot be before the effective date.');
    expect(db.clientAgreement.update).not.toHaveBeenCalled();
  });

  it('writes one edit row for a changed fee, prefixed and with the new title as reason', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(current());
    await service.update(OWNER, CLIENT, AGR, {
      feePaise: 700000,
      title: 'Renewed MSA',
    });
    expect(writeCommercialEdits).toHaveBeenCalledWith(db, {
      clientId: CLIENT,
      rows: [
        { field: 'agreement.feePaise', fromValue: '500000', toValue: '700000' },
      ],
      reason: 'Agreement: Renewed MSA',
      changedById: OWNER.id,
    });
  });

  it('activating a draft with terms counts as a commercial change against no terms', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(
      current({ status: 'DRAFT' }),
    );
    await service.update(OWNER, CLIENT, AGR, { status: 'ACTIVE' });
    const rows = vi.mocked(writeCommercialEdits).mock.calls[0][1].rows;
    expect(rows.map((r) => [r.field, r.fromValue])).toEqual([
      ['agreement.serviceType', null],
      ['agreement.commercialModel', null],
      ['agreement.feePaise', null],
    ]);
  });

  it('ending an active agreement counts as dropping its terms', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(current());
    await service.update(OWNER, CLIENT, AGR, { status: 'TERMINATED' });
    const rows = vi.mocked(writeCommercialEdits).mock.calls[0][1].rows;
    expect(rows.map((r) => [r.field, r.toValue])).toEqual([
      ['agreement.serviceType', null],
      ['agreement.commercialModel', null],
      ['agreement.feePaise', null],
    ]);
  });

  it('a draft that stays a draft with changed terms is a plain diff', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(
      current({ status: 'DRAFT' }),
    );
    await service.update(OWNER, CLIENT, AGR, { feePaise: 1 });
    const rows = vi.mocked(writeCommercialEdits).mock.calls[0][1].rows;
    expect(rows).toEqual([
      { field: 'agreement.feePaise', fromValue: '500000', toValue: '1' },
    ]);
  });
});

describe('ClientAgreementsService.archive', () => {
  it('sets archivedAt and archivedById', async () => {
    const { db, service } = setup();
    await service.archive(OWNER, CLIENT, AGR);
    expect(db.clientAgreement.update).toHaveBeenCalledWith({
      where: { id: AGR },
      data: {
        archivedAt: new Date('2026-12-06T10:00:00Z'),
        archivedById: OWNER.id,
      },
      select: expect.any(Object),
    });
  });

  it.each([
    ['ACTIVE', ['agreement.commercialModel', 'agreement.feePaise']],
    ['DRAFT', []],
  ] as const)(
    'logs the terms a %s agreement takes away, so the client is approved again (T-2507, D-2171)',
    async (status, fields) => {
      const { db, service } = setup();
      db.clientAgreement.findFirst.mockResolvedValue({
        ...agRow(),
        title: 'Master agreement',
        serviceType: 'RECRUITMENT',
        commercialModel: 'FLAT',
        feePaise: 500000,
        feeBasisPoints: null,
        minFeePaise: null,
        feeBase: null,
        status,
      });
      await service.archive(OWNER, CLIENT, AGR);
      const input = vi.mocked(writeCommercialEdits).mock.calls[0]![1];
      expect(input.reason).toBe('Agreement archived: Master agreement');
      expect(input.rows.map((r) => r.field)).toEqual(
        expect.arrayContaining([...fields]),
      );
      if (fields.length === 0) expect(input.rows).toEqual([]);
    },
  );

  it('a second archive (or an out-of-scope agreement) is a 404 with no update', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(service.archive(OWNER, CLIENT, AGR)).rejects.toThrow(
      'This agreement was not found.',
    );
    expect(db.clientAgreement.update).not.toHaveBeenCalled();
  });
});

describe('ClientAgreementsService.versions', () => {
  it('is a 404 for an agreement outside scope', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(service.versions(MANAGER, CLIENT, AGR, q())).rejects.toThrow(
      'This agreement was not found.',
    );
    expect(db.clientAgreement.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: AGR, clientId: CLIENT }, clientAgreementScope(MANAGER)],
      },
      select: { id: true },
    });
    expect(db.clientAgreementVersion.findMany).not.toHaveBeenCalled();
  });

  it('pages newest first with ISO upload times', async () => {
    const { db, service } = setup();
    db.clientAgreementVersion.findMany.mockResolvedValue([
      { id: 'v2', version: 2, uploadedAt: new Date('2026-11-01T05:00:00Z') },
    ]);
    db.clientAgreementVersion.count.mockResolvedValue(2);
    const out = await service.versions(
      OWNER,
      CLIENT,
      AGR,
      q({ page: 2, pageSize: 1 }),
    );
    expect(db.clientAgreementVersion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agreementId: AGR },
        orderBy: { version: 'desc' },
        skip: 1,
        take: 1,
      }),
    );
    expect(out.items[0].uploadedAt).toBe('2026-11-01T05:00:00.000Z');
    expect(out.total).toBe(2);
  });
});

describe('ClientAgreementsService.addVersion', () => {
  it('is a 404 before any file validation for an out-of-scope caller', async () => {
    const { db, storage, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(
      service.addVersion(MANAGER, CLIENT, AGR, pdf({ size: 0 })),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing file', undefined, 'Choose the agreement file to upload.'],
    ['an empty file', pdf({ size: 0 }), 'The agreement file is empty.'],
    ['an oversized file', pdf({ size: AGREEMENT_MAX_BYTES + 1 }), null],
    [
      'a file that is not a PDF',
      pdf({ originalname: 'msa.docx' }),
      'The agreement must be a PDF file.',
    ],
    [
      'a PDF name with other bytes',
      pdf({ buffer: Buffer.from('PK\u0003\u0004') }),
      'The agreement must be a PDF file.',
    ],
  ])('refuses %s and writes no file', async (_n, file, message) => {
    const { storage, service } = setup();
    const result = service.addVersion(OWNER, CLIENT, AGR, file as never);
    await expect(result).rejects.toBeInstanceOf(BadRequestException);
    if (message) await expect(result).rejects.toThrow(message);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('accepts a file of exactly the size limit', async () => {
    const { service } = setup();
    await expect(
      service.addVersion(
        OWNER,
        CLIENT,
        AGR,
        pdf({ size: AGREEMENT_MAX_BYTES }),
      ),
    ).resolves.toBeDefined();
  });

  it.each([
    [null, 1],
    [4, 5],
  ])(
    'numbers the version from the highest so far (%s gives %s)',
    async (max, next) => {
      const { db, storage, limits, service } = setup();
      db.clientAgreementVersion.aggregate.mockResolvedValue({
        _max: { version: max },
      });
      await service.addVersion(OWNER, CLIENT, AGR, pdf());
      expect(db.clientAgreementVersion.create).toHaveBeenCalledWith({
        data: {
          agreementId: AGR,
          version: next,
          fileKey: 'key-1.pdf',
          fileName: 'msa.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 2048,
          uploadedById: OWNER.id,
        },
        select: expect.any(Object),
      });
      expect(storage.write).toHaveBeenCalledWith(
        'key-1.pdf',
        expect.any(Buffer),
      );
      expect(limits.assertWithin).toHaveBeenCalledWith(
        db,
        OWNER.agencyId,
        'STORAGE_BYTES',
        2048,
      );
    },
  );

  it('removes the stored file and rethrows the original error when the transaction fails', async () => {
    const { storage, limits, service } = setup();
    const over = new Error('storage limit');
    limits.assertWithin.mockRejectedValue(over);
    await expect(service.addVersion(OWNER, CLIENT, AGR, pdf())).rejects.toBe(
      over,
    );
    expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
  });

  it('still rethrows the original error when the cleanup itself fails', async () => {
    const { storage, limits, service } = setup();
    const over = new Error('storage limit');
    limits.assertWithin.mockRejectedValue(over);
    storage.remove.mockRejectedValue(new Error('disk gone'));
    await expect(service.addVersion(OWNER, CLIENT, AGR, pdf())).rejects.toBe(
      over,
    );
  });

  it('returns what alsoInTx answers, and rolls the file back when it throws', async () => {
    const { storage, service } = setup();
    const out = await service.addVersion(
      OWNER,
      CLIENT,
      AGR,
      pdf(),
      async (_tx, added) => ({
        saw: added.version,
      }),
    );
    expect(out.result).toEqual({ saw: 1 });
    const boom = new Error('dates');
    await expect(
      service.addVersion(OWNER, CLIENT, AGR, pdf(), () => Promise.reject(boom)),
    ).rejects.toBe(boom);
    expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
  });

  it('upload answers only the version', async () => {
    const { service } = setup();
    const out = await service.upload(OWNER, CLIENT, AGR, pdf());
    expect(out).toMatchObject({
      version: 1,
      uploadedAt: '2026-12-06T10:00:00.000Z',
    });
    expect(out).not.toHaveProperty('result');
  });
});

describe('ClientAgreementsService.respondTo', () => {
  it('is a 404 for an unknown or out-of-scope agreement', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(service.respondTo(MANAGER, CLIENT, AGR)).rejects.toThrow(
      'This agreement was not found.',
    );
    expect(db.clientAgreement.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: AGR, clientId: CLIENT }, clientAgreementScope(MANAGER)],
      },
      select: expect.any(Object),
    });
  });

  it('answers the fresh agreement with the caller’s fee visibility', async () => {
    const { service } = setup();
    expect((await service.respondTo(OWNER, CLIENT, AGR)).feePaise).toBe(500000);
    expect((await service.respondTo(TL, CLIENT, AGR)).feePaise).toBeNull();
  });
});

describe('ClientAgreementsService.download', () => {
  const stream = () => ({ destroy: vi.fn() }) as unknown as ReadStream;

  it.each([0, -1, 2_147_483_648])(
    'version %s is a 404 before any query',
    async (version) => {
      const { db, service } = setup();
      await expect(
        service.download(OWNER, CLIENT, AGR, version),
      ).rejects.toThrow('This version was not found.');
      expect(db.clientAgreement.findFirst).not.toHaveBeenCalled();
      expect(db.clientAgreementVersion.findUnique).not.toHaveBeenCalled();
    },
  );

  it.each([1, 2_147_483_647])(
    'version %s passes the range check',
    async (version) => {
      const { db, service } = setup();
      db.clientAgreement.findFirst.mockResolvedValue({ id: AGR });
      db.clientAgreementVersion.findUnique.mockResolvedValue(null);
      await expect(
        service.download(OWNER, CLIENT, AGR, version),
      ).rejects.toThrow('This version was not found.');
      expect(db.clientAgreementVersion.findUnique).toHaveBeenCalledWith({
        where: { agreementId_version: { agreementId: AGR, version } },
        select: expect.any(Object),
      });
    },
  );

  it('is a 404 for an agreement out of scope', async () => {
    const { db, service } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(service.download(MANAGER, CLIENT, AGR, 1)).rejects.toThrow(
      'This agreement was not found.',
    );
    expect(db.clientAgreementVersion.findUnique).not.toHaveBeenCalled();
  });

  it('a version whose file is gone is a 404 and leaves no read record', async () => {
    const { db, storage, service } = setup();
    db.clientAgreementVersion.findUnique.mockResolvedValue({
      id: 'v1',
      fileKey: 'k.pdf',
      fileName: 'msa.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue(null);
    await expect(service.download(OWNER, CLIENT, AGR, 1)).rejects.toThrow(
      'This version was not found.',
    );
    expect(recordSensitiveRead).not.toHaveBeenCalled();
  });

  it('records a sensitive read with the version row id and returns the stream', async () => {
    const { db, storage, service } = setup();
    const s = stream();
    db.clientAgreementVersion.findUnique.mockResolvedValue({
      id: 'v1',
      fileKey: 'k.pdf',
      fileName: 'msa.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue({ stream: s, size: 2048 });
    const out = await service.download(OWNER, CLIENT, AGR, 1);
    expect(recordSensitiveRead).toHaveBeenCalledWith(
      db,
      OWNER.id,
      'CLIENT_AGREEMENT',
      { clientId: CLIENT },
      'v1',
    );
    expect(out).toEqual({
      stream: s,
      fileName: 'msa.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    });
  });

  it('closes the opened stream and rethrows when the read record cannot be written', async () => {
    const { db, storage, service } = setup();
    const s = stream();
    db.clientAgreementVersion.findUnique.mockResolvedValue({
      id: 'v1',
      fileKey: 'k.pdf',
      fileName: 'msa.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue({ stream: s, size: 2048 });
    const down = new Error('audit down');
    vi.mocked(recordSensitiveRead).mockRejectedValueOnce(down);
    await expect(service.download(OWNER, CLIENT, AGR, 1)).rejects.toBe(down);
    expect(s.destroy).toHaveBeenCalledTimes(1);
  });
});
