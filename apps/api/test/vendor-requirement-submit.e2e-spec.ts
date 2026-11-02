import { randomInt, randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** Collects a binary body (supertest does not buffer a zip download). */
function binaryBody(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

/** The files of a zip, read through its central directory: name to text. */
function unzip(zip: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  const count = zip.readUInt16LE(zip.length - 12);
  let at = zip.readUInt32LE(zip.length - 6);
  for (let i = 0; i < count; i++) {
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26);
    out[zip.toString('utf8', at + 46, at + 46 + nameLength)] = inflateRawSync(
      zip.subarray(start, start + size),
    ).toString('utf8');
    at += 46 + nameLength;
  }
  return out;
}

// T-708 (D-090): a vendor submits a candidate against one of its assigned requirements, and
// downloads every assigned JD as one zip. The vendor still never sees a client.
describe('Vendor submits against a requirement, and Download all JDs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  const c: Record<string, string> = {};
  let clientMine: string;
  let clientName: string;
  let clientTheirs: string;

  async function vendor(label: string, ownerId = manager.id) {
    const row = await prisma.vendor.create({
      data: {
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  async function job(
    clientId: string,
    title: string,
    extra: {
      status?: 'OPEN' | 'ON_HOLD' | 'CLOSED';
      archived?: boolean;
      description?: string | null;
    } = {},
  ) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
        status: extra.status ?? 'OPEN',
        archivedAt: extra.archived ? new Date() : null,
        location: 'Surat',
        description:
          extra.description === undefined
            ? `${title}: two years of experience.`
            : extra.description,
      },
      select: { id: true },
    });
    return row.id;
  }

  const share = (vendorId: string, requirementId: string) =>
    prisma.vendorRequirement.create({
      data: { vendorId, requirementId, assignedById: boss.id },
    });

  /** A vendor with a portal login, signed in: its `fa_vendor_session` cookie. */
  async function vendorCookie(vendorId: string) {
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await post(c.boss, `/vendors/${vendorId}/login`, {
      email,
      password: PASSWORD,
    });
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  const submit = (cookie: string, body: object) =>
    http()
      .post('/api/v1/vendor-portal/submissions')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  function body(extra: object = {}) {
    return {
      name: 'Deepa',
      phone: randomPhone(),
      email: `deepa+${randomUUID()}@candidate.test`,
      currentLocation: 'Pune',
      experienceMonths: 30,
      currentCtcPaise: 24_000_000,
      expectedCtcPaise: 30_000_000,
      noticePeriodDays: 15,
      consent: true,
      ...extra,
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.rec = await sessionFor(rec);

    const client = async (name: string, managerId: string) => {
      const row = await prisma.client.create({
        data: {
          name: `Deepa ${run} ${name}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true, name: true },
      });
      clientIds.push(row.id);
      return row;
    };
    const mine = await client('Textiles', manager.id);
    clientMine = mine.id;
    clientName = mine.name;
    clientTheirs = (await client('Mills', other.id)).id;
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: { vendorId: { in: vendorIds } },
      select: { id: true },
    });
    const candidateIds = candidates.map((x) => x.id);
    const submissions = await prisma.submission.findMany({
      where: { candidateId: { in: candidateIds } },
      select: { id: true },
    });
    const submissionIds = submissions.map((s) => s.id);
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId: { in: submissionIds } },
    });
    await prisma.submission.deleteMany({
      where: { id: { in: submissionIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.prescreenQuestion.deleteMany({
      where: { requirement: { clientId: { in: clientIds } } },
    });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('submit against a requirement', () => {
    it('is refused (400) on a requirement with required pre-screening questions, leaving no candidate (T-888, D-157)', async () => {
      const v = await vendor('Screened');
      const r = await job(clientMine, 'Screened job');
      await share(v, r);
      await prisma.prescreenQuestion.create({
        data: {
          requirementId: r,
          text: 'Own laptop?',
          type: 'YES_NO',
          mandatory: true,
        },
      });
      const cookie = await vendorCookie(v);
      const input = body({ requirementId: r });
      await submit(cookie, input).expect(400);
      expect(
        await prisma.candidate.count({ where: { phone: input.phone } }),
      ).toBe(0);
    });

    it('links the candidate to the chosen requirement for staff and tells the vendor nothing about the job', async () => {
      const v = await vendor('Link');
      const r = await job(clientMine, 'Sales executive');
      const shared = await job(clientMine, 'Other shared job');
      await share(v, r);
      await share(v, shared);
      const cookie = await vendorCookie(v);

      const input = body({ requirementId: r });
      const res = await submit(cookie, input);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      // The vendor's answer: its own fields, stage = where staff put it, never the job or client.
      expect(res.body).toMatchObject({ name: 'Deepa', stage: 'INTERESTED' });
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(r);
      expect(text).not.toContain(clientName);
      expect(res.body).not.toHaveProperty('requirementId');

      // The Manager who owns the vendor sees the submission on exactly that requirement.
      const list = await get(
        c.manager,
        `/submissions?candidateId=${res.body.id}`,
      ).expect(200);
      expect(list.body.total).toBe(1);
      expect(list.body.items[0]).toMatchObject({
        stage: 'INTERESTED',
        owner: { id: manager.id },
        requirement: { id: r },
      });
      const candidate = await get(
        c.manager,
        `/candidates/${res.body.id}`,
      ).expect(200);
      expect(candidate.body.vendor).toMatchObject({ id: v });

      // The stage log says where it came from.
      const log = await get(
        c.manager,
        `/submissions/${list.body.items[0].id}/stage-changes`,
      ).expect(200);
      expect(log.body.items[0]).toMatchObject({
        fromStage: null,
        toStage: 'INTERESTED',
        note: `Submitted by vendor Deepa ${run} Link.`,
      });

      // Another Manager does not see it; the vendor's own list shows the stage only.
      const theirs = await get(
        c.other,
        `/submissions?candidateId=${res.body.id}`,
      ).expect(200);
      expect(theirs.body.total).toBe(0);
      const mine = await get(cookie, '/vendor-portal/submissions').expect(200);
      expect(JSON.stringify(mine.body)).not.toContain(clientName);
      expect(mine.body.items[0].stage).toBe('INTERESTED');
    });

    it('still takes a candidate with no requirement: no submission is made', async () => {
      const v = await vendor('Plain');
      const cookie = await vendorCookie(v);
      const res = await submit(cookie, body()).expect(201);
      expect(res.body.stage).toBeNull();
      const count = await prisma.submission.count({
        where: { candidateId: res.body.id },
      });
      expect(count).toBe(0);
    });

    it('is one 400 sentence, and no candidate, for a requirement that is not an open one assigned to this vendor', async () => {
      const v = await vendor('Refuse');
      const stranger = await vendor('Stranger');
      const mine = await job(clientMine, 'Mine job');
      const closed = await job(clientMine, 'Closed job', { status: 'CLOSED' });
      const held = await job(clientMine, 'Held job', { status: 'ON_HOLD' });
      const archived = await job(clientMine, 'Archived job', {
        archived: true,
      });
      const unshared = await job(clientMine, 'Unshared job');
      const theirs = await job(clientMine, 'Stranger job');
      for (const r of [mine, closed, held, archived]) await share(v, r);
      await share(stranger, theirs);
      const cookie = await vendorCookie(v);

      const sentences = new Set<string>();
      for (const r of [
        closed,
        held,
        archived,
        unshared,
        theirs,
        randomUUID(),
      ]) {
        const input = body({ requirementId: r });
        const res = await submit(cookie, input);
        expect(res.status, r).toBe(400);
        sentences.add(res.body.message);
        // Nothing was created: the phone is still free.
        expect(
          await prisma.candidate.count({ where: { phone: input.phone } }),
        ).toBe(0);
      }
      expect([...sentences]).toEqual([
        'Choose one of your assigned requirements.',
      ]);
      const notUuid = await submit(cookie, body({ requirementId: 'abc' }));
      expect(notUuid.status).toBe(400);
      expect(notUuid.body.fields).toHaveProperty('requirementId');
      // The open assigned one still works.
      await submit(cookie, body({ requirementId: mine })).expect(201);
    });

    it('is the same 400, and no candidate, when the job is outside the vendor’s manager scope now', async () => {
      const v = await vendor('Moved');
      const r = await job(clientMine, 'Moved job');
      await share(v, r);
      const cookie = await vendorCookie(v);
      // The client moves to another Manager after the job was shared.
      await prisma.client.update({
        where: { id: clientMine },
        data: { managerId: other.id },
      });
      try {
        const input = body({ requirementId: r });
        const res = await submit(cookie, input);
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(
          'Choose one of your assigned requirements.',
        );
        expect(
          await prisma.candidate.count({ where: { phone: input.phone } }),
        ).toBe(0);
      } finally {
        await prisma.client.update({
          where: { id: clientMine },
          data: { managerId: manager.id },
        });
      }
    });

    it('a duplicate phone is still the one 409 sentence and adds no second submission', async () => {
      const v = await vendor('Dup');
      const r = await job(clientMine, 'Dup job');
      await share(v, r);
      const cookie = await vendorCookie(v);
      const input = body({ requirementId: r });
      const first = await submit(cookie, input).expect(201);
      const again = await submit(cookie, {
        ...input,
        email: `deepa+${randomUUID()}@candidate.test`,
      });
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(
        'We already have this candidate, so it cannot be submitted again.',
      );
      expect(
        await prisma.submission.count({
          where: { candidateId: first.body.id },
        }),
      ).toBe(1);
    });

    it('is the same 400, and no candidate, for a job whose client is archived, and the job leaves the list and the zip', async () => {
      const v = await vendor('ArchivedClient');
      const archivedClient = await prisma.client.create({
        data: {
          name: `Deepa ${run} Archived`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(archivedClient.id);
      const r = await job(archivedClient.id, 'Archived client job');
      const open = await job(clientMine, 'Open client job');
      await share(v, r);
      await share(v, open);
      const cookie = await vendorCookie(v);
      await get(cookie, '/vendor-portal/requirements')
        .expect(200)
        .expect((res) => expect(res.body.total).toBe(2));
      await prisma.client.update({
        where: { id: archivedClient.id },
        data: { archivedAt: new Date() },
      });
      const input = body({ requirementId: r });
      const res = await submit(cookie, input);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        'Choose one of your assigned requirements.',
      );
      expect(
        await prisma.candidate.count({ where: { phone: input.phone } }),
      ).toBe(0);
      const list = await get(cookie, '/vendor-portal/requirements').expect(200);
      expect((list.body.items as { id: string }[]).map((i) => i.id)).toEqual([
        open,
      ]);
      await get(cookie, `/vendor-portal/requirements/${r}`).expect(404);
      const zip = await http()
        .get('/api/v1/vendor-portal/requirements/jds.zip')
        .set('Cookie', cookie)
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(Object.keys(unzip(zip.body as Buffer))).toEqual([
        `Open client job ${run}-JD.txt`,
      ]);
    });

    it('a staff session cannot submit through the portal (401)', async () => {
      const r = await job(clientMine, 'Staff job');
      await http()
        .post('/api/v1/vendor-portal/submissions')
        .set('Cookie', c.manager)
        .set('X-Requested-With', 'fetch')
        .send(body({ requirementId: r }))
        .expect(401);
    });
  });

  describe('GET /vendor-portal/requirements/jds.zip', () => {
    it('holds one text file per open assigned requirement and nothing of the client or of any other job', async () => {
      const v = await vendor('Zip');
      const other2 = await vendor('ZipOther');
      const a = await job(clientMine, 'Sales executive', {
        description: 'Field sales.\nWeekly reports.',
      });
      const b = await job(clientTheirs, 'Accounts assistant', {
        description: null,
      });
      // Same title as `a`: the second file is numbered.
      const dup = await job(clientMine, 'Sales executive');
      const closed = await job(clientMine, 'Closed job', { status: 'CLOSED' });
      const held = await job(clientMine, 'Held job', { status: 'ON_HOLD' });
      const archived = await job(clientMine, 'Archived job', {
        archived: true,
      });
      const unshared = await job(clientMine, 'Unshared job');
      const strangers = await job(clientMine, 'Strangers job');
      for (const r of [a, b, dup, closed, held, archived]) await share(v, r);
      await share(other2, strangers);
      void unshared;
      const cookie = await vendorCookie(v);

      const res = await http()
        .get('/api/v1/vendor-portal/requirements/jds.zip')
        .set('Cookie', cookie)
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(res.headers['content-type']).toMatch(/application\/zip/);
      expect(res.headers['content-disposition']).toContain(
        'filename="Assigned-JDs.zip"',
      );
      const files = unzip(res.body as Buffer);
      expect(Object.keys(files).sort()).toEqual(
        [
          `Accounts assistant ${run}-JD.txt`,
          `Sales executive ${run}-JD.txt`,
          `Sales executive ${run} (2)-JD.txt`,
        ].sort(),
      );
      expect(files[`Accounts assistant ${run}-JD.txt`]).toBe(
        `Accounts assistant ${run}\nLocation: Surat\n\nNo further details have been shared for this requirement yet.\n`,
      );
      const all = Object.values(files).join('\n');
      expect(all).toContain('Field sales.\nWeekly reports.');
      // Nothing of the client (names of both clients), of any other job, or a requirement id.
      expect(all).not.toContain('Deepa ' + run);
      for (const id of [
        a,
        b,
        dup,
        closed,
        held,
        archived,
        unshared,
        strangers,
      ]) {
        expect(all).not.toContain(id);
      }
      expect(all).not.toMatch(
        /Closed job|Held job|Archived job|Unshared job|Strangers job/,
      );
      // The same JD downloads one at a time with the same text.
      const single = await get(cookie, `/vendor-portal/requirements/${b}/jd`)
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect((single.body as Buffer).toString('utf8')).toBe(
        files[`Accounts assistant ${run}-JD.txt`],
      );
    });

    it('downloads one JD whose title has an emoji at the file name limit (200, not a 500)', async () => {
      const v = await vendor('Emoji');
      const row = await prisma.requirement.create({
        data: {
          clientId: clientMine,
          title: `${'x'.repeat(119)}😀tail`,
          createdById: manager.id,
          status: 'OPEN',
          description: 'Emoji job.',
        },
        select: { id: true },
      });
      await share(v, row.id);
      const cookie = await vendorCookie(v);
      const single = await get(
        cookie,
        `/vendor-portal/requirements/${row.id}/jd`,
      )
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(single.headers['content-disposition']).toContain(
        `filename*=UTF-8''${'x'.repeat(119)}%F0%9F%98%80-JD.txt`,
      );
      const zip = await http()
        .get('/api/v1/vendor-portal/requirements/jds.zip')
        .set('Cookie', cookie)
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(Object.keys(unzip(zip.body as Buffer))).toEqual([
        `${'x'.repeat(119)}😀-JD.txt`,
      ]);
    });

    it('is 404 when nothing is shared, and 401 for no session, a staff session or a staff route', async () => {
      const v = await vendor('ZipNone');
      const cookie = await vendorCookie(v);
      const none = await get(cookie, '/vendor-portal/requirements/jds.zip');
      expect(none.status).toBe(404);
      expect(none.body.message).toBe(
        'No requirements have been shared with you yet.',
      );
      await http()
        .get('/api/v1/vendor-portal/requirements/jds.zip')
        .expect(401);
      for (const staff of [c.boss, c.manager, c.rec]) {
        await get(staff, '/vendor-portal/requirements/jds.zip').expect(401);
      }
    });
  });
});
