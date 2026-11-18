import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ERASED_CANDIDATE_NAME, ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-839 (F-106): consent log, data subject requests, the Owner's queue, export, erasure and review list.
describe('Candidate consent and privacy (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function team() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const otherTl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherRec = await createDeepa('RECRUITER', otherTl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        email: `deepa${randomInt(1e9)}@example.com`,
        currentCompany: 'Acme',
        notes: 'Likes remote work',
        ownerId: rec.id,
      },
    });
    return {
      boss,
      rec,
      candidate,
      cookie: {
        boss: await sessionFor(boss),
        manager: await sessionFor(manager),
        tl: await sessionFor(tl),
        otherTl: await sessionFor(otherTl),
        rec: await sessionFor(rec),
        otherRec: await sessionFor(otherRec),
        accounts: await sessionFor(accounts),
      },
    };
  }

  const agencyIds: string[] = [];

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const by = { in: userIds };
    await prisma.candidateConsentEvent.deleteMany({
      where: { recordedById: by },
    });
    await prisma.candidatePrivacyRequest.deleteMany({
      where: { requestedById: by },
    });
    await prisma.candidateNote.deleteMany({ where: { authorId: by } });
    await prisma.candidateContact.deleteMany({
      where: { contactedById: by },
    });
    await prisma.jobApplicationRemarkChange.deleteMany({
      where: { changedById: by },
    });
    await prisma.jobApplication.deleteMany({
      where: { requirement: { createdById: by } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: by } });
    await prisma.requirement.deleteMany({ where: { createdById: by } });
    await prisma.client.deleteMany({ where: { createdById: by } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: by, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: by } });
    await app.close();
  });

  describe('consent', () => {
    it('records, shows the newest answer and refuses a repeat', async () => {
      const t = await team();
      const url = `/candidates/${t.candidate.id}/consent`;
      const none = await get(t.cookie.rec, url).expect(200);
      expect(none.body.purposes).toHaveLength(2);
      expect(none.body.purposes[0].status).toBeNull();

      await post(t.cookie.rec, url, {
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'VERBAL',
        note: ' on the screening call ',
      }).expect(201);
      await post(t.cookie.rec, url, {
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'EMAIL',
      }).expect(409);
      await post(t.cookie.rec, url, {
        purpose: 'PROCESSING',
        status: 'WITHDRAWN',
        source: 'EMAIL',
      }).expect(201);

      const now = await get(t.cookie.rec, url).expect(200);
      const processing = now.body.purposes.find(
        (p: { purpose: string }) => p.purpose === 'PROCESSING',
      );
      expect(processing.status).toBe('WITHDRAWN');
      expect(processing.recordedBy.id).toBe(t.rec.id);
      const events = await get(t.cookie.rec, `${url}/events`).expect(200);
      expect(events.body.total).toBe(2);
      expect(events.body.items[1].note).toBe('on the screening call');
    });

    it('400 for a bad value', async () => {
      const t = await team();
      await post(t.cookie.rec, `/candidates/${t.candidate.id}/consent`, {
        purpose: 'NOPE',
        status: 'GRANTED',
        source: 'VERBAL',
      }).expect(400);
    });

    it('shows a vendor confirmation as granted processing until staff record one', async () => {
      const t = await team();
      const vendor = await prisma.vendor.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa vendor ${randomInt(1e9)}`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
          ownerId: t.boss.id,
          createdById: t.boss.id,
        },
      });
      await prisma.candidate.update({
        where: { id: t.candidate.id },
        data: { vendorId: vendor.id, vendorConsentAt: new Date() },
      });
      const res = await get(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/consent`,
      ).expect(200);
      expect(res.body.vendorConsentAt).not.toBeNull();
      expect(res.body.purposes[0]).toMatchObject({
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'VENDOR',
      });
      await prisma.candidate.update({
        where: { id: t.candidate.id },
        data: { vendorId: null, vendorConsentAt: null },
      });
      await prisma.vendor.delete({ where: { id: vendor.id } });
    });

    it('follows candidate scope; Accounts is 403', async () => {
      const t = await team();
      const url = `/candidates/${t.candidate.id}/consent`;
      await get(t.cookie.tl, url).expect(200);
      await get(t.cookie.otherTl, url).expect(404);
      await get(t.cookie.otherRec, url).expect(404);
      await get(t.cookie.accounts, url).expect(403);
      await post(t.cookie.accounts, url, {
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'VERBAL',
      }).expect(403);
      await post(t.cookie.otherRec, url, {
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'VERBAL',
      }).expect(404);
    });
  });

  describe('requests', () => {
    it('logs a request with a due day, one open per kind, and lists it', async () => {
      const t = await team();
      const url = `/candidates/${t.candidate.id}/privacy-requests`;
      const res = await post(t.cookie.rec, url, {
        kind: 'ACCESS',
        note: 'Asked on the phone',
      }).expect(201);
      expect(res.body.status).toBe('OPEN');
      expect(res.body.overdue).toBe(false);
      const days =
        (new Date(res.body.dueAt).getTime() -
          new Date(res.body.createdAt).getTime()) /
        86_400_000;
      expect(Math.round(days)).toBe(30);
      await post(t.cookie.rec, url, { kind: 'ACCESS' }).expect(409);
      await post(t.cookie.rec, url, { kind: 'ERASURE' }).expect(201);
      await post(t.cookie.rec, url, { kind: 'WRONG' }).expect(400);
      const list = await get(t.cookie.rec, url).expect(200);
      expect(list.body.total).toBe(2);
      await get(t.cookie.otherRec, url).expect(404);
      await post(t.cookie.accounts, url, { kind: 'ACCESS' }).expect(403);
    });

    it('queue, export, resolve are Owner only', async () => {
      const t = await team();
      const made = await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ACCESS' },
      ).expect(201);
      const id = made.body.id as string;
      for (const who of ['manager', 'tl', 'rec', 'accounts'] as const) {
        await get(t.cookie[who], '/privacy/requests').expect(403);
        await get(t.cookie[who], `/privacy/requests/${id}/export`).expect(403);
        await post(t.cookie[who], `/privacy/requests/${id}/complete`).expect(
          403,
        );
        await get(t.cookie[who], '/privacy/review').expect(403);
      }
      const queue = await get(t.cookie.boss, '/privacy/requests?status=OPEN');
      expect(queue.status).toBe(200);
      expect(queue.body.items.some((r: { id: string }) => r.id === id)).toBe(
        true,
      );
    });

    it('exports the profile, consent, notes and contacts of an access request', async () => {
      const t = await team();
      await prisma.candidateNote.create({
        data: {
          candidateId: t.candidate.id,
          authorId: t.rec.id,
          body: 'Call back Monday',
        },
      });
      await post(t.cookie.rec, `/candidates/${t.candidate.id}/consent`, {
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'WRITTEN',
      }).expect(201);
      const made = await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ACCESS' },
      ).expect(201);
      const res = await get(
        t.cookie.boss,
        `/privacy/requests/${made.body.id}/export`,
      ).expect(200);
      expect(res.body.profile.name).toBe('Deepa');
      expect(res.body.profile.currentCompany).toBe('Acme');
      expect(res.body.consent).toHaveLength(1);
      expect(res.body.notes[0].body).toBe('Call back Monday');
      const done = await post(
        t.cookie.boss,
        `/privacy/requests/${made.body.id}/complete`,
        { note: 'Sent by email' },
      ).expect(200);
      expect(done.body.status).toBe('COMPLETED');
      expect(done.body.resolvedBy.id).toBe(t.boss.id);
      await post(
        t.cookie.boss,
        `/privacy/requests/${made.body.id}/complete`,
      ).expect(409);
    });

    it('does not export an erasure request', async () => {
      const t = await team();
      const made = await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ERASURE' },
      ).expect(201);
      await get(
        t.cookie.boss,
        `/privacy/requests/${made.body.id}/export`,
      ).expect(400);
    });

    it('declining needs a reason and ends the request', async () => {
      const t = await team();
      const made = await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ERASURE' },
      ).expect(201);
      const path = `/privacy/requests/${made.body.id}/reject`;
      await post(t.cookie.boss, path, {}).expect(400);
      const res = await post(t.cookie.boss, path, {
        note: 'Active placement, kept for the contract',
      }).expect(200);
      expect(res.body.status).toBe('REJECTED');
      await post(t.cookie.boss, path, { note: 'again' }).expect(409);
      const fresh = await prisma.candidate.findUniqueOrThrow({
        where: { id: t.candidate.id },
      });
      expect(fresh.erasedAt).toBeNull();
      expect(fresh.name).toBe('Deepa');
      // The slot is free again.
      await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ERASURE' },
      ).expect(201);
    });

    it('marks an open request past its due day as overdue', async () => {
      const t = await team();
      const made = await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ACCESS' },
      ).expect(201);
      await prisma.candidatePrivacyRequest.update({
        where: { id: made.body.id },
        data: { dueAt: new Date(Date.now() - 86_400_000) },
      });
      const list = await get(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
      ).expect(200);
      expect(list.body.items[0].overdue).toBe(true);
    });
  });

  describe('erasure', () => {
    it('blanks the personal fields, archives, keeps the row and blocks more', async () => {
      const t = await team();
      await prisma.candidateNote.create({
        data: {
          candidateId: t.candidate.id,
          authorId: t.rec.id,
          body: 'Lives in Pune',
        },
      });
      await prisma.candidateContact.create({
        data: {
          candidateId: t.candidate.id,
          contactedById: t.rec.id,
          channel: 'CALL',
          outcome: 'INTERESTED',
          note: 'Wants 20 LPA',
        },
      });
      await post(t.cookie.rec, `/candidates/${t.candidate.id}/consent`, {
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'VERBAL',
        note: 'said yes',
      }).expect(201);
      const made = await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ERASURE' },
      ).expect(201);
      const done = await post(
        t.cookie.boss,
        `/privacy/requests/${made.body.id}/complete`,
        { note: 'Confirmed by phone' },
      ).expect(200);
      expect(done.body.candidate).toMatchObject({
        name: ERASED_CANDIDATE_NAME,
        erased: true,
      });

      const row = await prisma.candidate.findUniqueOrThrow({
        where: { id: t.candidate.id },
        include: { noteLog: true, contacts: true, consentEvents: true },
      });
      expect(row.name).toBe(ERASED_CANDIDATE_NAME);
      expect(row.phone).toBe(`erased-${t.candidate.id}`);
      expect(row.email).toBeNull();
      expect(row.currentCompany).toBeNull();
      expect(row.notes).toBeNull();
      expect(row.erasedAt).not.toBeNull();
      expect(row.archivedAt).not.toBeNull();
      expect(row.noteLog[0].body).toBe('[erased]');
      expect(row.noteLog[0].archivedAt).not.toBeNull();
      expect(row.contacts[0].note).toBeNull();
      expect(row.consentEvents[0].note).toBeNull();

      await post(t.cookie.rec, `/candidates/${t.candidate.id}/consent`, {
        purpose: 'PROCESSING',
        status: 'WITHDRAWN',
        source: 'VERBAL',
      }).expect(409);
      await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ACCESS' },
      ).expect(409);
      const queue = await get(t.cookie.boss, '/privacy/requests?pageSize=100');
      const mine = queue.body.items.find(
        (r: { id: string }) => r.id === made.body.id,
      );
      expect(mine.candidate.erased).toBe(true);
    });
  });

  describe('erasure of job applications (T-2096)', () => {
    it('clears what the applicant typed on applications converted into the person, and leaves others alone', async () => {
      const t = await team();
      const client = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Textiles ${randomInt(1e9)}`,
          managerId: t.boss.id,
          createdById: t.boss.id,
        },
      });
      const job = await prisma.requirement.create({
        data: { clientId: client.id, title: 'Telecaller', createdById: t.boss.id },
      });
      const typed = {
        requirementId: job.id,
        name: 'Deepa',
        phone: randomPhone(),
        email: 'deepa.applicant@example.com',
        skills: 'Tally',
        note: 'Can join next week',
        experienceYears: 3,
        remark: 'Spoke on the phone',
        remarkedAt: new Date(),
        remarkedById: t.rec.id,
      };
      const converted = await prisma.jobApplication.create({
        data: {
          ...typed,
          candidateId: t.candidate.id,
          convertedAt: new Date(),
          convertedById: t.rec.id,
          remarkChanges: {
            create: {
              toRemark: 'Spoke on the phone',
              changedById: t.rec.id,
            },
          },
        },
      });
      const other = await prisma.jobApplication.create({ data: typed });
      const made = await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ERASURE' },
      ).expect(201);
      await post(t.cookie.boss, `/privacy/requests/${made.body.id}/complete`, {
        note: 'Confirmed by phone',
      }).expect(200);

      const erased = await prisma.jobApplication.findUniqueOrThrow({
        where: { id: converted.id },
        include: { remarkChanges: true },
      });
      expect(erased).toMatchObject({
        name: ERASED_CANDIDATE_NAME,
        phone: `erased-${t.candidate.id}`,
        email: null,
        skills: null,
        note: null,
        experienceYears: null,
        remark: null,
        // The record of the conversion stays.
        candidateId: t.candidate.id,
        requirementId: job.id,
      });
      expect(erased.remarkChanges[0]).toMatchObject({
        fromRemark: null,
        toRemark: null,
      });
      // An application never linked to the person is not theirs to erase here.
      const untouched = await prisma.jobApplication.findUniqueOrThrow({
        where: { id: other.id },
      });
      expect(untouched).toMatchObject({ name: 'Deepa', skills: 'Tally' });
    });
  });

  describe('unconverted job applications of the person (T-2114)', () => {
    async function jobIn(agencyId: string, createdById: string) {
      const client = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa Mills ${randomInt(1e9)}`,
          managerId: createdById,
          createdById,
        },
      });
      return prisma.requirement.create({
        data: { clientId: client.id, title: 'Packer', createdById },
      });
    }

    async function forms() {
      const t = await team();
      const job = await jobIn(BOOTSTRAP_AGENCY_ID, t.boss.id);
      const agency = await prisma.agency.create({
        data: { name: `Deepa Other ${randomInt(1e9)}` },
        select: { id: true },
      });
      agencyIds.push(agency.id);
      const elsewhere = await jobIn(agency.id, t.boss.id);
      const typed = { name: 'Deepa', skills: 'Packing', note: 'Weekends too' };
      const byPhone = await prisma.jobApplication.create({
        data: {
          ...typed,
          requirementId: job.id,
          phone: t.candidate.phone,
          resumeKey: `missing-${randomInt(1e9)}.pdf`,
          resumeFileName: 'deepa.pdf',
          resumeMimeType: 'application/pdf',
          resumeSizeBytes: 10,
        },
      });
      const byEmail = await prisma.jobApplication.create({
        data: {
          ...typed,
          requirementId: job.id,
          phone: randomPhone(),
          email: t.candidate.email!.toUpperCase(),
        },
      });
      const stranger = await prisma.jobApplication.create({
        data: { ...typed, requirementId: job.id, phone: randomPhone() },
      });
      const otherAgency = await prisma.jobApplication.create({
        data: {
          ...typed,
          requirementId: elsewhere.id,
          phone: t.candidate.phone,
        },
      });
      return { t, byPhone, byEmail, stranger, otherAgency };
    }

    it('the access export lists the forms with their phone or email in the agency, not others', async () => {
      const { t, byPhone, byEmail } = await forms();
      const made = await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ACCESS' },
      ).expect(201);
      const res = await get(
        t.cookie.boss,
        `/privacy/requests/${made.body.id}/export`,
      ).expect(200);
      const refs = (res.body.jobApplications as { reference: string }[]).map(
        (a) => a.reference,
      );
      const ref = (code: number) => `APP-${String(code).padStart(4, '0')}`;
      expect(refs.sort()).toEqual([ref(byPhone.code), ref(byEmail.code)].sort());
      expect(res.body.jobApplications[0]).toMatchObject({
        job: 'Packer',
        name: 'Deepa',
        skills: 'Packing',
      });
    });

    it('an erasure blanks the forms with their phone or email in the agency and drops their resume; others stay', async () => {
      const { t, byPhone, byEmail, stranger, otherAgency } = await forms();
      const made = await post(
        t.cookie.rec,
        `/candidates/${t.candidate.id}/privacy-requests`,
        { kind: 'ERASURE' },
      ).expect(201);
      await post(t.cookie.boss, `/privacy/requests/${made.body.id}/complete`, {
        note: 'Confirmed by phone',
      }).expect(200);
      for (const id of [byPhone.id, byEmail.id]) {
        const row = await prisma.jobApplication.findUniqueOrThrow({
          where: { id },
        });
        expect(row).toMatchObject({
          name: ERASED_CANDIDATE_NAME,
          phone: `erased-${t.candidate.id}`,
          email: null,
          skills: null,
          note: null,
          resumeKey: null,
          resumeFileName: null,
          candidateId: null,
        });
      }
      for (const id of [stranger.id, otherAgency.id]) {
        const row = await prisma.jobApplication.findUniqueOrThrow({
          where: { id },
        });
        expect(row).toMatchObject({ name: 'Deepa', skills: 'Packing' });
      }
    });
  });

  describe('review list', () => {
    it('lists only active candidates untouched for the review period', async () => {
      const t = await team();
      const stale = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: t.rec.id,
        },
      });
      await prisma.$executeRaw`UPDATE "candidates" SET "updatedAt" = now() - interval '800 days' WHERE "id" = ${stale.id}`;
      const res = await get(t.cookie.boss, '/privacy/review?pageSize=100');
      expect(res.status).toBe(200);
      expect(res.body.days).toBe(730);
      const ids = res.body.items.map((r: { id: string }) => r.id);
      expect(ids).toContain(stale.id);
      expect(ids).not.toContain(t.candidate.id);

      // A fresh consent record counts as activity.
      await post(t.cookie.rec, `/candidates/${stale.id}/consent`, {
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'VERBAL',
      }).expect(201);
      const after = await get(t.cookie.boss, '/privacy/review?pageSize=100');
      expect(after.body.items.map((r: { id: string }) => r.id)).not.toContain(
        stale.id,
      );
    });
  });
});
