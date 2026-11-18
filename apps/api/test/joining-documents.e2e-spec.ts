import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JOINING_DOCUMENT_TYPES, ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  logInterested,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

describe('Joining documents (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const post = (cookie: string, path: string, body?: object) =>
    send('post', cookie, path, body);
  const patch = (cookie: string, path: string, body?: object) =>
    send('patch', cookie, path, body);

  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherTl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${uniqueName()} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: { create: { userId: rec.id, assignedById: manager.id } },
      },
      select: { id: true },
    });
    return {
      tl,
      requirement,
      managerCookie: await sessionFor(manager),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      otherTlCookie: await sessionFor(otherTl),
      accountsCookie: await sessionFor(accounts),
    };
  }

  /** A recruiter's candidate put forward, then moved to `stage`. */
  async function submitted(stage: Stage = 'SELECTED') {
    const b = await branch();
    const candidate = await post(b.recCookie, '/candidates', {
      name: uniqueName(),
      phone: randomPhone(),
    });
    expect(candidate.status, JSON.stringify(candidate.body)).toBe(201);
    await logInterested(prisma, candidate.body.id);
    const res = await post(b.recCookie, '/submissions', {
      candidateId: candidate.body.id,
      requirementId: b.requirement.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const submissionId = res.body.id as string;
    await post(b.tlCookie, `/submissions/${submissionId}/move`, {
      stage,
    }).expect(200);
    return { ...b, submissionId };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.joiningDocument.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joiningChange.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  /** A selected candidate with a joining date, ready for the kit. */
  async function joined() {
    const s = await submitted();
    const res = await post(s.tlCookie, '/joinings', {
      submissionId: s.submissionId,
      joiningDate: '2026-11-03',
    }).expect(201);
    return { ...s, joiningId: res.body.id as string };
  }

  const docs = (cookie: string, id: string) =>
    get(cookie, `/joinings/${id}/documents`);

  it('lists every document as pending for a new joining, and the joining counts them (200)', async () => {
    const { tlCookie, joiningId } = await joined();
    const res = await docs(tlCookie, joiningId).expect(200);
    expect(res.body.pendingCount).toBe(JOINING_DOCUMENT_TYPES.length);
    expect(
      res.body.items.map((i: { documentType: string }) => i.documentType),
    ).toEqual([...JOINING_DOCUMENT_TYPES]);
    expect(res.body.items[0]).toMatchObject({
      status: 'PENDING',
      tickedBy: null,
      tickedAt: null,
    });
    const joining = await get(tlCookie, `/joinings/${joiningId}`).expect(200);
    expect(joining.body.pendingDocuments).toBe(JOINING_DOCUMENT_TYPES.length);
  });

  it('ticks and waives documents, records who, and moves the pending count on the list (200)', async () => {
    const { tlCookie, managerCookie, tl, joiningId } = await joined();
    const ticked = await patch(
      tlCookie,
      `/joinings/${joiningId}/documents/ID_PROOF`,
      { status: 'RECEIVED' },
    ).expect(200);
    expect(ticked.body).toMatchObject({
      documentType: 'ID_PROOF',
      status: 'RECEIVED',
      tickedBy: { id: tl.id },
    });
    await patch(managerCookie, `/joinings/${joiningId}/documents/PHOTO`, {
      status: 'WAIVED',
    }).expect(200);
    const res = await docs(tlCookie, joiningId).expect(200);
    expect(res.body.pendingCount).toBe(JOINING_DOCUMENT_TYPES.length - 2);
    const list = await get(
      tlCookie,
      '/joinings?month=2026-11&pageSize=100',
    ).expect(200);
    expect(
      list.body.items.find((j: { id: string }) => j.id === joiningId)
        .pendingDocuments,
    ).toBe(JOINING_DOCUMENT_TYPES.length - 2);
    // Setting Pending again undoes a tick and keeps one row per document.
    await patch(tlCookie, `/joinings/${joiningId}/documents/ID_PROOF`, {
      status: 'PENDING',
    }).expect(200);
    const again = await docs(tlCookie, joiningId).expect(200);
    expect(again.body.pendingCount).toBe(JOINING_DOCUMENT_TYPES.length - 1);
    expect(await prisma.joiningDocument.count({ where: { joiningId } })).toBe(
      2,
    );
  });

  it('rejects a bad status, an unknown document and unknown fields (400)', async () => {
    const { tlCookie, joiningId } = await joined();
    const path = `/joinings/${joiningId}/documents`;
    const bad = await patch(tlCookie, `${path}/ID_PROOF`, {
      status: 'DONE',
    }).expect(400);
    expect(bad.body.message).toEqual(
      expect.arrayContaining(['Choose Pending, Received or Waived.']),
    );
    await patch(tlCookie, `${path}/ID_PROOF`, {}).expect(400);
    const unknown = await patch(tlCookie, `${path}/VISA`, {
      status: 'RECEIVED',
    }).expect(400);
    expect(unknown.body.message).toBe(
      'Choose one of the documents on the list.',
    );
    await patch(tlCookie, `${path}/ID_PROOF`, {
      status: 'RECEIVED',
      tickedById: randomUUID(),
    }).expect(400);
    await docs(tlCookie, 'nope').expect(400);
  });

  it('is a 404 outside the caller’s scope and for an unknown joining', async () => {
    const a = await joined();
    const b = await joined();
    // Another manager's and another team lead's kit is invisible, read or write.
    await docs(b.managerCookie, a.joiningId).expect(404);
    await patch(
      b.managerCookie,
      `/joinings/${a.joiningId}/documents/ID_PROOF`,
      { status: 'RECEIVED' },
    ).expect(404);
    await docs(a.otherTlCookie, a.joiningId).expect(404);
    await patch(
      a.otherTlCookie,
      `/joinings/${a.joiningId}/documents/ID_PROOF`,
      { status: 'RECEIVED' },
    ).expect(404);
    await docs(a.tlCookie, randomUUID()).expect(404);
    expect(
      await prisma.joiningDocument.count({ where: { joiningId: a.joiningId } }),
    ).toBe(0);
  });

  it('is 403 for a Recruiter, 403 for Accounts on a write, and needs a session', async () => {
    const { recCookie, accountsCookie, joiningId } = await joined();
    await docs(recCookie, joiningId).expect(403);
    await patch(recCookie, `/joinings/${joiningId}/documents/ID_PROOF`, {
      status: 'RECEIVED',
    }).expect(403);
    await patch(accountsCookie, `/joinings/${joiningId}/documents/ID_PROOF`, {
      status: 'RECEIVED',
    }).expect(403);
    await http().get(`/api/v1/joinings/${joiningId}/documents`).expect(401);
  });
});
