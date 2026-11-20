import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa agreement\n%%EOF\n');

const randomPhone = () =>
  `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

/** Collects a binary response body into a Buffer (supertest only parses text and JSON). */
function binary(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

// T-2211f (D-22211f): staff file downloads are sensitive reads. A vendor's signed agreement and each agreement version's
// PDF, a client agreement version and an offer letter PDF each leave one `sensitive_reads` row (who, which file, whose
// record), shown in the Audit Center like the other reads. A refused download writes nothing.
describe('Sensitive reads: file downloads (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  let owner: TestUser;
  let manager: TestUser;
  let recruiter: TestUser;
  let ownerCookie: string;
  let otherManagerCookie: string;
  let accountsCookie: string;
  let vendorId: string;
  let vendorName: string;
  let vendorVersionId: string;
  let clientId: string;
  let clientName: string;
  let clientAgreementId: string;
  let candidateId: string;
  let candidateCode: number;
  let letterId: string;

  const http = () => request(app.getHttpServer());
  const send = (
    method: 'post' | 'put',
    path: string,
    cookie: string,
    body?: object,
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie)
      .send(body);
  const attach = (method: 'post' | 'put', path: string, cookie: string) =>
    http()
      [method](`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie)
      .attach('file', PDF, 'Signed agreement.pdf');
  const download = (path: string, cookie: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse(binary);

  const readsOf = (actorId: string) =>
    prisma.sensitiveRead.findMany({
      where: { actorId },
      orderBy: { createdAt: 'asc' },
      select: {
        kind: true,
        candidateId: true,
        employeeId: true,
        vendorId: true,
        clientId: true,
        recordId: true,
      },
    });

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t2211f-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    owner = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', owner.id);
    const otherManager = await createDeepa('MANAGER', owner.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    ownerCookie = await sessionFor(owner);
    otherManagerCookie = await sessionFor(otherManager);
    accountsCookie = await sessionFor(accounts);

    vendorName = `Deepa Staffing ${randomUUID().slice(0, 8)}`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: vendorName,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    vendorId = vendor.id;
    await attach('put', `/vendors/${vendorId}/agreement`, ownerCookie).expect(
      200,
    );
    const version = await send(
      'post',
      `/vendors/${vendorId}/agreements`,
      ownerCookie,
      {
        effectiveFrom: '2026-01-01',
        payoutKind: 'FLAT',
        payoutFlatPaise: 7_000_000,
        payoutDays: 10,
        replacementDays: 30,
      },
    ).expect(201);
    vendorVersionId = version.body.id as string;
    await attach(
      'put',
      `/vendors/${vendorId}/agreements/${vendorVersionId}/file`,
      ownerCookie,
    ).expect(200);

    clientName = `Deepa Textiles ${randomUUID().slice(0, 8)}`;
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: clientName,
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    clientId = client.id;
    const agreement = await send(
      'post',
      `/clients/${clientId}/agreements`,
      ownerCookie,
      { kind: 'MSA', title: 'Deepa MSA', effectiveOn: '2026-04-01' },
    ).expect(201);
    clientAgreementId = agreement.body.id as string;
    await attach(
      'post',
      `/clients/${clientId}/agreements/${clientAgreementId}/versions`,
      ownerCookie,
    ).expect(201);

    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: recruiter.id,
      },
      select: { id: true, code: true },
    });
    candidateId = candidate.id;
    candidateCode = candidate.code;
    const requirement = await prisma.requirement.create({
      data: { clientId, title: 'Telecaller', createdById: manager.id },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    const letter = await prisma.offerLetter.create({
      data: {
        submissionId: submission.id,
        version: 1,
        joiningDate: new Date('2099-01-05'),
        designation: 'Telecaller',
        annualCtcPaise: 30_000_000,
        body: '',
        candidateName: 'Deepa',
        clientName,
        jobTitle: 'Telecaller',
        createdById: manager.id,
      },
      select: { id: true },
    });
    letterId = letter.id;
  });

  afterAll(async () => {
    await prisma.sensitiveRead.deleteMany({
      where: { actorId: { in: userIds } },
    });
    await prisma.offerLetter.deleteMany({
      where: { submission: { candidateId } },
    });
    await prisma.submission.deleteMany({ where: { candidateId } });
    await prisma.candidate.deleteMany({ where: { id: candidateId } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.clientAgreementVersion.deleteMany({
      where: { agreement: { clientId } },
    });
    await prisma.clientAgreement.deleteMany({ where: { clientId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    await prisma.vendorDocumentEvent.deleteMany({
      where: { document: { vendorId } },
    });
    await prisma.vendorAgreementEvent.deleteMany({
      where: { agreement: { vendorId } },
    });
    await prisma.vendorCommercialAgreement.deleteMany({ where: { vendorId } });
    await prisma.vendor.deleteMany({ where: { id: vendorId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  it('leaves one row per download, naming the file and whose record it is', async () => {
    await download(`/vendors/${vendorId}/agreement`, ownerCookie).expect(200);
    await download(
      `/vendors/${vendorId}/agreements/${vendorVersionId}/file`,
      ownerCookie,
    ).expect(200);
    await download(
      `/clients/${clientId}/agreements/${clientAgreementId}/versions/1/file`,
      ownerCookie,
    ).expect(200);
    await download(`/offer-letters/${letterId}/pdf`, ownerCookie).expect(200);

    const version = await prisma.clientAgreementVersion.findFirstOrThrow({
      where: { agreementId: clientAgreementId, version: 1 },
      select: { id: true },
    });
    const none = {
      candidateId: null,
      employeeId: null,
      vendorId: null,
      clientId: null,
    };
    expect(await readsOf(owner.id)).toEqual([
      { ...none, kind: 'VENDOR_AGREEMENT', vendorId, recordId: null },
      {
        ...none,
        kind: 'VENDOR_AGREEMENT',
        vendorId,
        recordId: vendorVersionId,
      },
      { ...none, kind: 'CLIENT_AGREEMENT', clientId, recordId: version.id },
      { ...none, kind: 'OFFER_LETTER', candidateId, recordId: letterId },
    ]);
  });

  it('writes nothing for a download refused by scope, role or a missing file', async () => {
    // Another Manager: not their vendor or client (404); Accounts: offer letters are not theirs (403).
    await download(`/vendors/${vendorId}/agreement`, otherManagerCookie).expect(
      404,
    );
    await download(
      `/clients/${clientId}/agreements/${clientAgreementId}/versions/1/file`,
      otherManagerCookie,
    ).expect(404);
    await download(`/offer-letters/${letterId}/pdf`, accountsCookie).expect(
      403,
    );
    await download(
      `/clients/${clientId}/agreements/${clientAgreementId}/versions/9/file`,
      ownerCookie,
    ).expect(404);
    await download(`/offer-letters/${randomUUID()}/pdf`, ownerCookie).expect(
      404,
    );
    const actors = userIds.filter((id) => id !== owner.id);
    expect(
      await prisma.sensitiveRead.count({ where: { actorId: { in: actors } } }),
    ).toBe(0);
    expect(
      await prisma.sensitiveRead.count({ where: { actorId: owner.id } }),
    ).toBe(4);
  });

  it('shows the downloads in the Audit Center like the other reads', async () => {
    const audit = await http()
      .get(`/api/v1/audit-events?area=ACCESS&actorId=${owner.id}&pageSize=100`)
      .set('Cookie', ownerCookie)
      .expect(200);
    const rows = audit.body.items.map(
      (i: {
        action: string;
        subject: string | null;
        detail: string | null;
      }) => [i.action, i.subject, i.detail],
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        ['Vendor agreement downloaded', vendorName, 'Signed agreement'],
        ['Vendor agreement downloaded', vendorName, 'Version 1'],
        ['Client agreement downloaded', clientName, 'Deepa MSA, version 1'],
        [
          'Offer letter downloaded',
          `CAND-${String(candidateCode).padStart(4, '0')}`,
          'Version 1',
        ],
      ]),
    );
  });
});
