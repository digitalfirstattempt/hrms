import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  changeBehindLock,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const randomPhone = () =>
  `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
const PDF = Buffer.from('%PDF-1.7\nDeepa resume coverage\n%%EOF\n');

/** Candidates: custom field filters and sorts of every type, the required-field sentence, and resume file refusals. */
describe('Candidates coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let otherRecruiter: TestUser;
  const c: Record<string, string> = {};
  const fieldIds: string[] = [];
  let clientId: string;
  let requirementId: string;
  const tag = randomUUID().slice(0, 6);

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
  const putResume = (
    cookie: string,
    id: string,
    data: Buffer | null,
    name = 'resume.pdf',
  ) => {
    let req = http()
      .put(`/api/v1/candidates/${id}/resume`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
    if (data) req = req.attach('file', data, name);
    return req;
  };

  async function field(label: string, type: string, extra: object = {}) {
    const res = await send('post', c.boss, '/candidate-fields', {
      label: `${label} ${tag}`,
      type,
      ...extra,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    fieldIds.push(res.body.id);
    return res.body.id as string;
  }

  async function candidate(cookie: string, values: object = {}) {
    const res = await send('post', cookie, '/candidates', {
      name: 'Deepa',
      phone: randomPhone(),
      customFields: values,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-candidates-cov-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Candidates Coverage ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
    otherRecruiter = await createDeepa('RECRUITER', tl.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(recruiter);
    c.other = await sessionFor(otherRecruiter);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa Textiles ${tag}`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: {
          clientId,
          title: 'Telecaller',
          createdById: manager.id,
          assignments: {
            create: [recruiter, otherRecruiter].map((u) => ({
              userId: u.id,
              assignedById: manager.id,
            })),
          },
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    const mine = { ownerId: { in: userIds } };
    const candidates = await prisma.candidate.findMany({
      where: mine,
      select: { id: true },
    });
    const ids = candidates.map((x) => x.id);
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: ids } } },
    });
    await prisma.submission.deleteMany({ where: { candidateId: { in: ids } } });
    await prisma.lead.deleteMany({ where: { agencyId } });
    await prisma.candidateMerge.deleteMany({
      where: { OR: [{ survivorId: { in: ids } }, { loserId: { in: ids } }] },
    });
    await prisma.candidateNote.deleteMany({
      where: { candidateId: { in: ids } },
    });
    await prisma.candidateConsentEvent.deleteMany({
      where: { candidateId: { in: ids } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: ids } } });
    await prisma.candidateContact.deleteMany({
      where: { candidateId: { in: ids } },
    });
    await prisma.candidateField.deleteMany({ where: { agencyId } });
    await prisma.requirementAssignment.deleteMany({ where: { requirementId } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of ['RECRUITER', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  it('filters by a date, a yes/no and a number, and says what is wrong with a value', async () => {
    const joined = await field('Joined on', 'DATE');
    const relocate = await field('Will relocate', 'BOOLEAN');
    const years = await field('Years', 'NUMBER');
    const a = await candidate(c.rec, {
      [joined]: '2026-03-01',
      [relocate]: true,
      [years]: 4,
    });
    const b = await candidate(c.rec, {
      [joined]: '2026-04-01',
      [relocate]: false,
      [years]: 7,
    });
    const other = await candidate(c.other, { [relocate]: true });
    const ids = async (qs: string) =>
      (
        (await get(c.rec, `/candidates?${qs}`).expect(200)).body.items as {
          id: string;
        }[]
      ).map((i) => i.id);
    expect(await ids(`customField=${joined}&customValue=2026-03-01`)).toEqual([
      a,
    ]);
    expect(await ids(`customField=${relocate}&customValue=true`)).toEqual([a]);
    expect(await ids(`customField=${relocate}&customValue=false`)).toEqual([b]);
    expect(await ids(`customField=${years}&customValue=7`)).toEqual([b]);
    expect(await ids(`customField=${relocate}&customValue=true`)).not.toContain(
      other,
    );
    for (const [fieldId, value, sentence] of [
      [joined, '2026-02-30', 'Enter a real date for'],
      [joined, 'soon', 'Enter a real date for'],
      [relocate, 'maybe', 'Choose yes or no for'],
      [years, 'many', 'Enter a number to filter'],
    ] as const) {
      const res = await get(
        c.rec,
        `/candidates?customField=${fieldId}&customValue=${value}`,
      );
      expect(res.status, `${value}`).toBe(400);
      expect(JSON.stringify(res.body)).toContain(sentence);
    }
  });

  it('sorts by a date, a yes/no and a number in both directions with missing values last', async () => {
    const date = await field('Start', 'DATE');
    const flag = await field('Flag', 'BOOLEAN');
    const score = await field('Score', 'NUMBER');
    const one = await candidate(c.rec, {
      [date]: '2026-01-10',
      [flag]: true,
      [score]: 30,
    });
    const two = await candidate(c.rec, {
      [date]: '2026-02-10',
      [flag]: false,
      [score]: 10,
    });
    const none = await candidate(c.rec, {});
    const none2 = await candidate(c.rec, {});
    const order = async (fieldId: string, dir: string) =>
      (
        (
          await get(
            c.rec,
            `/candidates?sortField=${fieldId}&sortDir=${dir}&pageSize=100`,
          ).expect(200)
        ).body.items as { id: string }[]
      )
        .map((i) => i.id)
        .filter((id) => [one, two, none, none2].includes(id));
    const missing = [none, none2].sort();
    const unordered = async (fieldId: string, dir: string) =>
      (await order(fieldId, dir)).slice(2);
    expect((await order(date, 'asc')).slice(0, 2)).toEqual([one, two]);
    expect((await order(date, 'desc')).slice(0, 2)).toEqual([two, one]);
    expect((await order(flag, 'asc')).slice(0, 2)).toEqual([two, one]);
    expect((await order(flag, 'desc')).slice(0, 2)).toEqual([one, two]);
    expect((await order(score, 'asc')).slice(0, 2)).toEqual([two, one]);
    expect((await order(score, 'desc')).slice(0, 2)).toEqual([one, two]);
    expect((await unordered(score, 'asc')).sort()).toEqual(missing);
    expect((await unordered(date, 'desc')).sort()).toEqual(missing);
    await get(
      c.rec,
      `/candidates?sortField=${randomUUID()}&sortDir=asc`,
    ).expect(400);
    await get(c.rec, `/candidates?sortField=${score}&sortDir=sideways`).expect(
      400,
    );
  });

  it('names every required field in one sentence before a submission, one, two or three', async () => {
    const names = ['Notice period', 'Expected pay', 'Current city'];
    const required: string[] = [];
    for (const name of names) {
      required.push(await field(name, 'TEXT', { requiredAtSubmission: true }));
    }
    try {
      const id = await candidate(c.rec, {});
      const body = { candidateId: id, requirementId };
      const all = await send('post', c.rec, '/submissions', body).expect(400);
      expect(all.body.message).toBe(
        `Fill in ${names[0]} ${tag}, ${names[1]} ${tag} and ${names[2]} ${tag} on the candidate before submitting.`,
      );
      await send('patch', c.rec, `/candidates/${id}`, {
        customFields: { [required[0]!]: '30 days' },
      }).expect(200);
      const two = await send('post', c.rec, '/submissions', body).expect(400);
      expect(two.body.message).toBe(
        `Fill in ${names[1]} ${tag} and ${names[2]} ${tag} on the candidate before submitting.`,
      );
      await send('patch', c.rec, `/candidates/${id}`, {
        customFields: { [required[1]!]: '6 LPA' },
      }).expect(200);
      const one = await send('post', c.rec, '/submissions', body).expect(400);
      expect(one.body.message).toBe(
        `Fill in ${names[2]} ${tag} on the candidate before submitting.`,
      );
      await send('patch', c.rec, `/candidates/${id}`, {
        customFields: { [required[2]!]: 'Pune' },
      }).expect(200);
      await send('post', c.rec, '/submissions', body).expect(201);
    } finally {
      await prisma.candidateField.updateMany({
        where: { id: { in: required } },
        data: { archivedAt: new Date() },
      });
    }
  });

  it('refuses a resume that is missing, empty, the wrong type or too large, and 404s a file that is gone', async () => {
    const id = await candidate(c.rec);
    expect((await putResume(c.rec, id, null)).status).toBe(400);
    expect((await putResume(c.rec, id, Buffer.alloc(0))).status).toBe(400);
    expect((await putResume(c.rec, id, Buffer.from('plain text'))).status).toBe(
      400,
    );
    const big = await putResume(
      c.rec,
      id,
      Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024 + 10, 9)]),
    );
    expect([400, 413]).toContain(big.status);
    expect((await putResume(c.other, id, PDF)).status).toBe(404);
    await get(c.rec, `/candidates/${id}/resume`).expect(404);
    expect(await readdir(uploadDir)).toHaveLength(0);
    // A path in the file name is cut down to its last part.
    const ok = await putResume(c.rec, id, PDF, '../..//Deepa CV.pdf');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.fileName).toBe('Deepa CV.pdf');
    const stored = await prisma.candidate.findUniqueOrThrow({
      where: { id },
      select: { resumeKey: true },
    });
    await get(c.tl, `/candidates/${id}/resume`).expect(200);
    await unlink(join(uploadDir, stored.resumeKey!));
    await get(c.rec, `/candidates/${id}/resume`).expect(404);
  });

  describe('merging records', () => {
    async function pair(survivorExtra: object = {}, loserExtra: object = {}) {
      const survivor = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa Survivor',
          phone: randomPhone(),
          ownerId: manager.id,
          ...survivorExtra,
        },
        select: { id: true, code: true },
      });
      const loser = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa Duplicate',
          phone: randomPhone(),
          ownerId: manager.id,
          ...loserExtra,
        },
        select: { id: true, code: true },
      });
      return { survivor, loser };
    }
    const submitTo = (candidateId: string, jobId: string, extra: object = {}) =>
      prisma.submission.create({
        data: {
          candidateId,
          requirementId: jobId,
          ownerId: manager.id,
          stage: 'CV_SUBMITTED',
          ...extra,
        },
        select: { id: true },
      });
    async function job(title: string) {
      const row = await prisma.requirement.create({
        data: { clientId, title: `${title} ${tag}`, createdById: manager.id },
        select: { id: true },
      });
      return row.id;
    }
    const vendor = async () =>
      (
        await prisma.vendor.create({
          data: {
            agencyId,
            name: `Deepa ${randomUUID().slice(0, 8)} agency`,
            city: 'Pune',
            contactName: 'Deepa',
            contactPhone: randomPhone(),
            ownerId: manager.id,
            createdById: boss.id,
          },
          select: { id: true },
        })
      ).id;

    it('blocks on a job both records are on and on different vendors, counting each in a sentence', async () => {
      const first = await job('Cashier');
      const second = await job('Teller');
      const { survivor, loser } = await pair();
      await submitTo(survivor.id, first);
      await submitTo(loser.id, first);
      const one = await get(
        c.manager,
        `/candidates/${survivor.id}/merge-preview?loserId=${loser.id}`,
      ).expect(200);
      expect(one.body.blockers).toEqual([
        '1 submission is for a job the other record is already on. Drop or archive one of each pair first.',
      ]);
      await submitTo(survivor.id, second);
      await submitTo(loser.id, second);
      const two = await get(
        c.manager,
        `/candidates/${survivor.id}/merge-preview?loserId=${loser.id}`,
      ).expect(200);
      expect(two.body.blockers[0]).toContain('2 submissions are for a job');
      const a = await vendor();
      const b = await vendor();
      const other = await pair(
        { vendorId: a, vendorConsentAt: new Date() },
        { vendorId: b, vendorConsentAt: new Date() },
      );
      const different = await get(
        c.manager,
        `/candidates/${other.survivor.id}/merge-preview?loserId=${other.loser.id}`,
      ).expect(200);
      expect(different.body.blockers).toEqual([
        'The two records belong to different vendors.',
      ]);
      const refused = await send(
        'post',
        c.manager,
        `/candidates/${other.survivor.id}/merge`,
        {
          loserId: other.loser.id,
          reason: 'Same person.',
        },
      ).expect(409);
      expect(refused.body.message).toBe(
        'The two records belong to different vendors.',
      );
      expect(
        await prisma.candidateMerge.count({
          where: { survivorId: other.survivor.id },
        }),
      ).toBe(0);
      await prisma.candidate.updateMany({
        where: { vendorId: { in: [a, b] } },
        data: { vendorId: null, vendorConsentAt: null },
      });
      await prisma.vendor.deleteMany({ where: { id: { in: [a, b] } } });
    });

    it("moves the duplicate's lead and notes to the survivor, and leaves its lead alone when the survivor has one", async () => {
      const { survivor, loser } = await pair();
      const lead = await prisma.lead.create({
        data: {
          agencyId,
          name: 'Deepa Lead',
          phone: randomPhone(),
          source: 'NAUKRI',
          ownerId: manager.id,
          candidateId: loser.id,
          convertedAt: new Date(),
          convertedById: manager.id,
        },
        select: { id: true },
      });
      await prisma.candidateNote.create({
        data: {
          candidateId: loser.id,
          authorId: manager.id,
          body: 'Called twice.',
        },
      });
      const preview = await get(
        c.manager,
        `/candidates/${survivor.id}/merge-preview?loserId=${loser.id}`,
      ).expect(200);
      expect(preview.body.counts).toMatchObject({ leads: 1, notes: 1 });
      const merged = await send(
        'post',
        c.manager,
        `/candidates/${survivor.id}/merge`,
        {
          loserId: loser.id,
          reason: 'Same person.',
        },
      );
      expect(merged.status, JSON.stringify(merged.body)).toBe(201);
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } }))
          .candidateId,
      ).toBe(survivor.id);
      expect(
        await prisma.candidateNote.count({
          where: { candidateId: survivor.id, body: 'Called twice.' },
        }),
      ).toBe(1);
      const list = await get(
        c.manager,
        `/candidates/${survivor.id}/merges`,
      ).expect(200);
      expect(list.body.items[0].counts).toMatchObject({ leads: 1, notes: 1 });
      // The survivor now has a lead: a second duplicate's lead stays where it is.
      const second = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa Third',
          phone: randomPhone(),
          ownerId: manager.id,
        },
        select: { id: true },
      });
      const secondLead = await prisma.lead.create({
        data: {
          agencyId,
          name: 'Deepa Lead Two',
          phone: randomPhone(),
          source: 'NAUKRI',
          ownerId: recruiter.id,
          candidateId: second.id,
          convertedAt: new Date(),
          convertedById: manager.id,
        },
        select: { id: true },
      });
      const again = await get(
        c.manager,
        `/candidates/${survivor.id}/merge-preview?loserId=${second.id}`,
      ).expect(200);
      expect(again.body.counts.leads).toBe(0);
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { id: secondLead.id } }))
          .candidateId,
      ).toBe(second.id);
      await prisma.lead.deleteMany({ where: { agencyId } });
    });

    it('will not undo a merge whose record of what it changed is missing or does not read back', async () => {
      const { survivor, loser } = await pair();
      const merged = await send(
        'post',
        c.manager,
        `/candidates/${survivor.id}/merge`,
        {
          loserId: loser.id,
          reason: 'Same person.',
        },
      );
      expect(merged.status, JSON.stringify(merged.body)).toBe(201);
      const merge = await prisma.candidateMerge.findFirstOrThrow({
        where: { survivorId: survivor.id },
        select: { id: true, moved: true },
      });
      const moved = merge.moved as Record<string, unknown>;
      const settledAt = new Date().toISOString();
      const variants: [string, unknown][] = [
        ['no undo record', { ...moved, undo: undefined }],
        ['undo that is a list', { ...moved, undo: [] }],
        [
          'a settled time that is not a time',
          { ...moved, undo: { settledAt: 'later', survivorBefore: null } },
        ],
        [
          'a missing settled time',
          { ...moved, undo: { survivorBefore: null } },
        ],
        [
          'survivorBefore that is a list',
          { ...moved, undo: { settledAt, survivorBefore: [] } },
        ],
        [
          'survivorBefore that is text',
          { ...moved, undo: { settledAt, survivorBefore: 'none' } },
        ],
        [
          'survivorBefore with keys missing',
          {
            ...moved,
            undo: { settledAt, survivorBefore: { vendorRemark: null } },
          },
        ],
        [
          'a consent time that is not a time',
          {
            ...moved,
            undo: {
              settledAt,
              survivorBefore: {
                vendorConsentAt: 'never',
                vendorRemark: null,
                submittedByVendorUserId: null,
              },
            },
          },
        ],
      ];
      for (const [label, value] of variants) {
        await prisma.candidateMerge.update({
          where: { id: merge.id },
          data: { moved: JSON.parse(JSON.stringify(value)) },
        });
        const res = await send(
          'post',
          c.boss,
          `/candidates/${survivor.id}/merges/${merge.id}/undo`,
          {
            reason: 'Mistake.',
          },
        );
        expect(res.status, label).toBe(409);
      }
      const listed = await get(
        c.manager,
        `/candidates/${survivor.id}/merges`,
      ).expect(200);
      expect(listed.body.items).toHaveLength(1);
      // A merge record that is not an object at all counts nothing moved.
      await prisma.candidateMerge.update({
        where: { id: merge.id },
        data: { moved: [] },
      });
      const bare = await get(
        c.manager,
        `/candidates/${survivor.id}/merges`,
      ).expect(200);
      expect(bare.body.items[0].counts).toMatchObject({
        submissions: 0,
        notes: 0,
        leads: 0,
      });
      expect(
        (await prisma.candidate.findUniqueOrThrow({ where: { id: loser.id } }))
          .archivedAt,
      ).not.toBeNull();
      expect(
        (
          await send(
            'post',
            c.manager,
            `/candidates/${survivor.id}/merges/${merge.id}/undo`,
            { reason: 'No.' },
          )
        ).status,
      ).toBe(403);
      await prisma.candidateMerge.deleteMany({
        where: { survivorId: survivor.id },
      });
    });
  });

  describe('field definitions, contacts and history', () => {
    it('refuses a duplicate name, an empty change, a required field that is also hidden and the 31st field', async () => {
      const base = await field('Dedupe', 'TEXT');
      const dup = await send('post', c.boss, '/candidate-fields', {
        label: `Dedupe ${tag}`,
        type: 'TEXT',
      });
      expect(dup.status).toBe(409);
      expect(dup.body.message).toBe('A field with this name already exists.');
      const other = await field('Other name', 'TEXT');
      const rename = await send('patch', c.boss, `/candidate-fields/${other}`, {
        label: `Dedupe ${tag}`,
      });
      expect(rename.status).toBe(409);
      const empty = await send('patch', c.boss, `/candidate-fields/${other}`, {
        label: null,
      });
      expect(empty.status).toBe(400);
      expect(JSON.stringify(empty.body)).toContain('label');
      await send('patch', c.boss, `/candidate-fields/${other}`, {
        options: null,
      }).expect(400);
      const hidden = await send('patch', c.boss, `/candidate-fields/${other}`, {
        requiredAtSubmission: true,
        hiddenFromRoles: ['RECRUITER'],
      });
      expect(hidden.status).toBe(400);
      await send('patch', c.boss, `/candidate-fields/${randomUUID()}`, {
        hint: 'No.',
      }).expect(404);
      await send(
        'post',
        c.boss,
        `/candidate-fields/${randomUUID()}/archive`,
      ).expect(404);
      for (const role of ['manager', 'tl', 'rec']) {
        await send('post', c[role]!, '/candidate-fields', {
          label: `Nope ${role} ${tag}`,
          type: 'TEXT',
        }).expect(403);
      }
      // Fill the agency up to its limit through the database, then one more is refused with 422.
      const live = await prisma.candidateField.count({
        where: { agencyId, archivedAt: null },
      });
      const filler = Array.from({ length: 30 - live }, (_, i) => ({
        agencyId,
        label: `Filler ${i} ${tag}`,
        type: 'TEXT' as const,
      }));
      await prisma.candidateField.createMany({ data: filler });
      const over = await send('post', c.boss, '/candidate-fields', {
        label: `One too many ${tag}`,
        type: 'TEXT',
      });
      expect(over.status).toBe(422);
      expect(over.body.message).toContain('at most 30 custom fields');
      const freed = await send(
        'post',
        c.boss,
        `/candidate-fields/${base}/archive`,
      ).expect(200);
      expect(freed.body.id).toBe(base);
      await send('post', c.boss, '/candidate-fields', {
        label: `Fits now ${tag}`,
        type: 'TEXT',
      }).expect(201);
      const created = await prisma.candidateField.findMany({
        where: { agencyId },
        select: { id: true },
      });
      fieldIds.push(...created.map((f) => f.id));
    });

    it('a contact logged while the candidate is archived is 404, and a candidate with no moves has an empty history', async () => {
      const id = await candidate(c.rec);
      const quiet = await get(c.rec, `/candidates/${id}/history`).expect(200);
      expect(quiet.body).toMatchObject({ items: [], total: 0 });
      const res = await changeBehindLock(
        prisma,
        'candidates',
        id,
        (tx) =>
          tx.candidate.update({
            where: { id },
            data: { archivedAt: new Date() },
          }),
        () =>
          send('post', c.rec, `/candidates/${id}/contacts`, {
            channel: 'CALL',
            outcome: 'NO_RESPONSE',
          }),
      );
      expect(res.status).toBe(404);
      expect(
        await prisma.candidateContact.count({ where: { candidateId: id } }),
      ).toBe(0);
    });

    it('shows a resume of an unknown type as a server error and no resume when its columns are blank', async () => {
      const id = await candidate(c.rec);
      await get(c.rec, `/candidates/${id}`).expect(200);
      await prisma.candidate.update({
        where: { id },
        data: {
          resumeKey: `${randomUUID()}.txt`,
          resumeFileName: 'resume.txt',
          resumeMimeType: 'text/plain',
          resumeSizeBytes: 10,
          resumeUploadedAt: new Date(),
        },
      });
      const broken = await get(c.rec, `/candidates/${id}`);
      expect(broken.status).toBe(500);
      await prisma.candidate.update({
        where: { id },
        data: {
          resumeKey: null,
          resumeFileName: null,
          resumeMimeType: null,
          resumeSizeBytes: null,
          resumeUploadedAt: null,
        },
      });
      const plain = await get(c.rec, `/candidates/${id}`).expect(200);
      expect(plain.body.resume).toBeNull();
    });

    it('will not undo a merge when the duplicate is no longer archived or a record changed after it', async () => {
      const survivor = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa Keep',
          phone: randomPhone(),
          ownerId: manager.id,
        },
        select: { id: true },
      });
      const loser = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa Drop',
          phone: randomPhone(),
          ownerId: manager.id,
        },
        select: { id: true },
      });
      await send('post', c.manager, `/candidates/${survivor.id}/merge`, {
        loserId: loser.id,
        reason: 'Same person.',
      }).expect(201);
      const merge = await prisma.candidateMerge.findFirstOrThrow({
        where: { survivorId: survivor.id },
        select: { id: true },
      });
      const settled = await prisma.candidate.findUniqueOrThrow({
        where: { id: loser.id },
        select: { updatedAt: true },
      });
      // Back to live without touching its change time: the merge cannot be undone.
      await prisma.$executeRaw`UPDATE "candidates" SET "archivedAt" = NULL, "updatedAt" = ${settled.updatedAt} WHERE "id" = ${loser.id}`;
      const live = await send(
        'post',
        c.boss,
        `/candidates/${survivor.id}/merges/${merge.id}/undo`,
        { reason: 'Mistake.' },
      );
      expect(live.status).toBe(409);
      expect(live.body.message).toContain('is no longer archived');
      await prisma.candidate.update({
        where: { id: loser.id },
        data: { name: 'Deepa Edited' },
      });
      const changed = await send(
        'post',
        c.boss,
        `/candidates/${survivor.id}/merges/${merge.id}/undo`,
        { reason: 'Mistake.' },
      );
      expect(changed.status).toBe(409);
      expect(changed.body.message).toContain('was changed after the merge');
      await send(
        'post',
        c.boss,
        `/candidates/${survivor.id}/merges/${randomUUID()}/undo`,
        { reason: 'None.' },
      ).expect(404);
    });
  });

  it('reads the moved rows of a merge defensively and still undoes it', async () => {
    const survivor = await prisma.candidate.create({
      data: {
        agencyId,
        name: 'Deepa Stay',
        phone: randomPhone(),
        ownerId: manager.id,
      },
      select: { id: true },
    });
    const loser = await prisma.candidate.create({
      data: {
        agencyId,
        name: 'Deepa Go',
        phone: randomPhone(),
        ownerId: manager.id,
      },
      select: { id: true },
    });
    await send('post', c.manager, `/candidates/${survivor.id}/merge`, {
      loserId: loser.id,
      reason: 'Same person.',
    }).expect(201);
    const merge = await prisma.candidateMerge.findFirstOrThrow({
      where: { survivorId: survivor.id },
      select: { id: true, moved: true },
    });
    const moved = merge.moved as Record<string, unknown>;
    await prisma.candidateMerge.update({
      where: { id: merge.id },
      data: {
        moved: JSON.parse(
          JSON.stringify({
            ...moved,
            notes: 'not a list',
            contacts: [7, null],
            tasks: {},
          }),
        ),
      },
    });
    const undone = await send(
      'post',
      c.boss,
      `/candidates/${survivor.id}/merges/${merge.id}/undo`,
      { reason: 'Mistake.' },
    );
    expect(undone.status, JSON.stringify(undone.body)).toBe(201);
    expect(
      (await prisma.candidate.findUniqueOrThrow({ where: { id: loser.id } }))
        .archivedAt,
    ).toBeNull();
    const row = await prisma.candidateMerge.findUniqueOrThrow({
      where: { id: merge.id },
    });
    expect(row.undoneById).toBe(boss.id);
    expect(row.undoneReason).toBe('Mistake.');
  });
});
