import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  deleteOwnAgency,
  logInterested,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-845 (F-112): agency-defined candidate fields. The Owner defines them, staff fill them in on a candidate, each value is
// checked by type, a merge keeps them and an erasure clears them.
describe('Custom candidate fields (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const fieldIds: string[] = [];
  let agencyId: string;
  const tag = randomUUID().slice(0, 8);

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send =
    (method: 'post' | 'patch') =>
    (cookie: string, path: string, body: object = {}) =>
      http()
        [method](`/api/v1${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body);
  const post = send('post');
  const patch = send('patch');

  async function team() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherRec = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    return {
      boss,
      manager,
      rec,
      cookie: {
        boss: await sessionFor(boss),
        manager: await sessionFor(manager),
        tl: await sessionFor(tl),
        rec: await sessionFor(rec),
        otherRec: await sessionFor(otherRec),
        accounts: await sessionFor(accounts),
      },
    };
  }

  /** A live field made by the Owner; removed again in `afterAll`. */
  async function field(
    cookie: string,
    label: string,
    type: string,
    extra: object = {},
  ): Promise<string> {
    const res = await post(cookie, '/candidate-fields', {
      label: `${label} ${tag}`,
      type,
      ...extra,
    }).expect(201);
    fieldIds.push(res.body.id);
    return res.body.id;
  }

  const newCandidate = (cookie: string, extra: object = {}) =>
    post(cookie, '/candidates', {
      name: 'Deepa',
      phone: randomPhone(),
      ...extra,
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Its own agency (T-2115): a field required at submission is agency-wide, and in the shared agency it blocked the
    // submissions of files running beside this one (offer-letters).
    agencyId = await useOwnAgency();
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.candidateMerge.deleteMany({
      where: { mergedById: { in: userIds } },
    });
    await prisma.candidateNote.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidatePrivacyRequest.deleteMany({ where: mine });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.candidateField.deleteMany({ where: { id: { in: fieldIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  describe('definitions', () => {
    it('lets the Owner add, edit and archive; others read only', async () => {
      const t = await team();
      const id = await field(t.cookie.boss, 'Preferred shift', 'SELECT', {
        options: ['Day', 'Night'],
        hint: 'Asked on the first call',
      });
      for (const who of ['manager', 'tl', 'rec'] as const) {
        const list = await get(t.cookie[who], '/candidate-fields').expect(200);
        expect(list.body.items.some((f: { id: string }) => f.id === id)).toBe(
          true,
        );
        await post(t.cookie[who], '/candidate-fields', {
          label: 'Nope',
          type: 'TEXT',
        }).expect(403);
        await patch(t.cookie[who], `/candidate-fields/${id}`, {
          label: 'Nope',
        }).expect(403);
        await post(t.cookie[who], `/candidate-fields/${id}/archive`).expect(
          403,
        );
      }
      await get(t.cookie.accounts, '/candidate-fields').expect(403);

      const edited = await patch(t.cookie.boss, `/candidate-fields/${id}`, {
        label: `Shift ${tag}`,
        options: ['Day', 'Night', 'Any'],
        hint: null,
      }).expect(200);
      expect(edited.body).toMatchObject({
        label: `Shift ${tag}`,
        type: 'SELECT',
        options: ['Day', 'Night', 'Any'],
        hint: null,
      });
      // The type is fixed.
      await patch(t.cookie.boss, `/candidate-fields/${id}`, {
        type: 'TEXT',
      }).expect(400);

      await post(t.cookie.boss, `/candidate-fields/${id}/archive`).expect(200);
      await post(t.cookie.boss, `/candidate-fields/${id}/archive`).expect(404);
      await patch(t.cookie.boss, `/candidate-fields/${id}`, {
        label: 'x',
      }).expect(404);
      const after = await get(t.cookie.rec, '/candidate-fields').expect(200);
      expect(after.body.items.some((f: { id: string }) => f.id === id)).toBe(
        false,
      );
    });

    it('refuses bad definitions', async () => {
      const t = await team();
      const boss = t.cookie.boss;
      await post(boss, '/candidate-fields', { label: '', type: 'TEXT' }).expect(
        400,
      );
      await post(boss, '/candidate-fields', {
        label: `Bad ${tag}`,
        type: 'COLOUR',
      }).expect(400);
      await post(boss, '/candidate-fields', {
        label: `Pick ${tag}`,
        type: 'SELECT',
      }).expect(400);
      await post(boss, '/candidate-fields', {
        label: `Pick ${tag}`,
        type: 'SELECT',
        options: ['A', 'a'],
      }).expect(400);
      await post(boss, '/candidate-fields', {
        label: `Text ${tag}`,
        type: 'TEXT',
        options: ['A'],
      }).expect(400);
      const id = await field(boss, 'Unique name', 'TEXT');
      const clash = await post(boss, '/candidate-fields', {
        label: `UNIQUE NAME ${tag}`,
        type: 'NUMBER',
      }).expect(409);
      expect(clash.body.message).toBe('A field with this name already exists.');
      const other = await field(boss, 'Another name', 'TEXT');
      await patch(boss, `/candidate-fields/${other}`, {
        label: `unique name ${tag}`,
      }).expect(409);
      await patch(boss, `/candidate-fields/${other}`, {
        options: ['A'],
      }).expect(400);
      // After archiving the first, the name is free again.
      await post(boss, `/candidate-fields/${id}/archive`).expect(200);
      await field(boss, 'Unique name', 'TEXT');
    });

    it('stops at the limit of live fields', async () => {
      const t = await team();
      const live = await prisma.candidateField.count({
        where: { agencyId, archivedAt: null },
      });
      const made: string[] = [];
      try {
        for (let i = live; i < 30; i += 1) {
          const row = await prisma.candidateField.create({
            data: {
              agencyId,
              label: `Filler ${tag} ${i}`,
              type: 'TEXT',
            },
          });
          made.push(row.id);
        }
        const res = await post(t.cookie.boss, '/candidate-fields', {
          label: `One too many ${tag}`,
          type: 'TEXT',
        }).expect(422);
        expect(res.body.message).toContain('at most 30');
      } finally {
        await prisma.candidateField.deleteMany({ where: { id: { in: made } } });
      }
    });
  });

  describe('values', () => {
    it('stores each type, returns them on read and list, and edits one at a time', async () => {
      const t = await team();
      const text = await field(t.cookie.boss, 'Languages', 'TEXT');
      const num = await field(t.cookie.boss, 'Vehicles', 'NUMBER');
      const day = await field(t.cookie.boss, 'Available from', 'DATE');
      const yes = await field(t.cookie.boss, 'Has laptop', 'BOOLEAN');
      const pick = await field(t.cookie.boss, 'Shift', 'SELECT', {
        options: ['Day', 'Night'],
      });
      const created = await newCandidate(t.cookie.rec, {
        customFields: {
          [text]: '  Hindi, Marathi ',
          [num]: 2.5,
          [day]: '2026-12-01',
          [yes]: false,
          [pick]: 'Night',
        },
      }).expect(201);
      expect(created.body.customFields).toEqual({
        [text]: 'Hindi, Marathi',
        [num]: 2.5,
        [day]: '2026-12-01',
        [yes]: false,
        [pick]: 'Night',
      });
      const id = created.body.id;
      const read = await get(t.cookie.rec, `/candidates/${id}`).expect(200);
      expect(read.body.customFields[pick]).toBe('Night');
      const list = await get(t.cookie.rec, '/candidates?q=Deepa').expect(200);
      const row = list.body.items.find((c: { id: string }) => c.id === id);
      expect(row.customFields[num]).toBe(2.5);

      // Only the fields sent change; null clears one; empty text clears too.
      const edited = await patch(t.cookie.rec, `/candidates/${id}`, {
        customFields: { [pick]: 'Day', [num]: null, [text]: '   ' },
      }).expect(200);
      expect(edited.body.customFields).toEqual({
        [day]: '2026-12-01',
        [yes]: false,
        [pick]: 'Day',
      });
      // A change of other columns leaves the values alone.
      const plain = await patch(t.cookie.rec, `/candidates/${id}`, {
        currentCompany: 'Acme',
      }).expect(200);
      expect(plain.body.customFields[pick]).toBe('Day');
      // An empty object changes nothing.
      await patch(t.cookie.rec, `/candidates/${id}`, {
        customFields: {},
      }).expect(200);
    });

    it('checks each value against its type', async () => {
      const t = await team();
      const text = await field(t.cookie.boss, 'Notes', 'TEXT');
      const num = await field(t.cookie.boss, 'Count', 'NUMBER');
      const day = await field(t.cookie.boss, 'On', 'DATE');
      const yes = await field(t.cookie.boss, 'Flag', 'BOOLEAN');
      const pick = await field(t.cookie.boss, 'Choice', 'SELECT', {
        options: ['Day', 'Night'],
      });
      const bad = [
        { [text]: 12 },
        { [text]: 'x'.repeat(501) },
        { [num]: '5' },
        { [num]: 1e13 },
        { [day]: '2026-02-30' },
        { [day]: '01/12/2026' },
        { [day]: 20261201 },
        { [yes]: 'yes' },
        { [pick]: 'Evening' },
        { [pick]: 3 },
        { [randomUUID()]: 'x' },
      ];
      for (const customFields of bad) {
        const res = await newCandidate(t.cookie.rec, { customFields }).expect(
          400,
        );
        const key = Object.keys(customFields)[0];
        expect(res.body.fields[`customFields.${key}`]).toHaveLength(1);
      }
      await newCandidate(t.cookie.rec, { customFields: 'x' }).expect(400);
      await newCandidate(t.cookie.rec, { customFields: [1] }).expect(400);
      const ok = await newCandidate(t.cookie.rec).expect(201);
      expect(ok.body.customFields).toEqual({});
      const res = await patch(t.cookie.rec, `/candidates/${ok.body.id}`, {
        customFields: { [num]: 'abc', [yes]: 1 },
      }).expect(400);
      expect(Object.keys(res.body.fields)).toHaveLength(2);
      const fresh = await get(t.cookie.rec, `/candidates/${ok.body.id}`);
      expect(fresh.body.customFields).toEqual({});
    });

    it('refuses an archived field but keeps the value already stored', async () => {
      const t = await team();
      const id = await field(t.cookie.boss, 'Old question', 'TEXT');
      const created = await newCandidate(t.cookie.rec, {
        customFields: { [id]: 'kept' },
      }).expect(201);
      await post(t.cookie.boss, `/candidate-fields/${id}/archive`).expect(200);
      await patch(t.cookie.rec, `/candidates/${created.body.id}`, {
        customFields: { [id]: 'new' },
      }).expect(400);
      const read = await get(t.cookie.rec, `/candidates/${created.body.id}`);
      expect(read.body.customFields[id]).toBe('kept');
      // An unrelated edit keeps it.
      const plain = await patch(
        t.cookie.rec,
        `/candidates/${created.body.id}`,
        {
          education: 'B.Com',
        },
      ).expect(200);
      expect(plain.body.customFields[id]).toBe('kept');
    });

    it('follows candidate scope on writes', async () => {
      const t = await team();
      const id = await field(t.cookie.boss, 'Scoped', 'TEXT');
      const created = await newCandidate(t.cookie.rec).expect(201);
      // A recruiter of the same team who does not own it cannot see or change it.
      await patch(t.cookie.otherRec, `/candidates/${created.body.id}`, {
        customFields: { [id]: 'x' },
      }).expect(404);
      await patch(t.cookie.accounts, `/candidates/${created.body.id}`, {
        customFields: { [id]: 'x' },
      }).expect(403);
      await patch(t.cookie.tl, `/candidates/${created.body.id}`, {
        customFields: { [id]: 'by team lead' },
      }).expect(200);
      // Archived candidates are not edited.
      await post(t.cookie.boss, `/candidates/${created.body.id}/archive`);
      await patch(t.cookie.boss, `/candidates/${created.body.id}`, {
        customFields: { [id]: 'late' },
      }).expect(404);
    });

    it('keeps both changes when two edits of different fields run at once', async () => {
      const t = await team();
      const a = await field(t.cookie.boss, 'Race A', 'TEXT');
      const b = await field(t.cookie.boss, 'Race B', 'TEXT');
      const created = await newCandidate(t.cookie.rec).expect(201);
      const url = `/candidates/${created.body.id}`;
      await Promise.all([
        patch(t.cookie.rec, url, { customFields: { [a]: 'one' } }).expect(200),
        patch(t.cookie.rec, url, { customFields: { [b]: 'two' } }).expect(200),
      ]);
      const read = await get(t.cookie.rec, url);
      expect(read.body.customFields).toEqual({ [a]: 'one', [b]: 'two' });
    });
  });

  describe('merge and privacy', () => {
    it('keeps the survivor values and adopts the duplicate values it lacks', async () => {
      const t = await team();
      const a = await field(t.cookie.boss, 'Merge A', 'TEXT');
      const b = await field(t.cookie.boss, 'Merge B', 'NUMBER');
      const c = await field(t.cookie.boss, 'Merge C', 'BOOLEAN');
      const keep = await newCandidate(t.cookie.rec, {
        customFields: { [a]: 'survivor' },
      }).expect(201);
      const dupe = await newCandidate(t.cookie.rec, {
        customFields: { [a]: 'duplicate', [b]: 7, [c]: true },
      }).expect(201);
      const preview = await get(
        t.cookie.boss,
        `/candidates/${keep.body.id}/merge-preview?loserId=${dupe.body.id}`,
      ).expect(200);
      expect(preview.body.adoptsCustomFields).toBe(2);
      const merged = await post(
        t.cookie.boss,
        `/candidates/${keep.body.id}/merge`,
        { loserId: dupe.body.id, reason: 'Same person, two entries' },
      ).expect(201);
      expect(merged.body.adoptedCustomFields).toBe(2);
      const read = await get(t.cookie.boss, `/candidates/${keep.body.id}`);
      expect(read.body.customFields).toEqual({
        [a]: 'survivor',
        [b]: 7,
        [c]: true,
      });
      // The duplicate keeps its own values (it is archived, not changed) and the merge records what moved.
      const loser = await get(t.cookie.boss, `/candidates/${dupe.body.id}`);
      expect(loser.body.customFields[a]).toBe('duplicate');
      const row = await prisma.candidateMerge.findUniqueOrThrow({
        where: { id: merged.body.id },
      });
      expect(row.moved).toMatchObject({ customFields: { [b]: 7, [c]: true } });
      const list = await get(
        t.cookie.boss,
        `/candidates/${keep.body.id}/merges`,
      ).expect(200);
      expect(list.body.items[0].adoptedCustomFields).toBe(2);
    });

    it('merges two records with no custom values', async () => {
      const t = await team();
      const keep = await newCandidate(t.cookie.rec).expect(201);
      const dupe = await newCandidate(t.cookie.rec).expect(201);
      const merged = await post(
        t.cookie.boss,
        `/candidates/${keep.body.id}/merge`,
        { loserId: dupe.body.id, reason: 'Same person' },
      ).expect(201);
      expect(merged.body.adoptedCustomFields).toBe(0);
    });

    it('erasing a merged candidate also clears the values the merge recorded', async () => {
      const t = await team();
      const a = await field(t.cookie.boss, 'Erase merged', 'TEXT');
      const keep = await newCandidate(t.cookie.rec).expect(201);
      const dupe = await newCandidate(t.cookie.rec, {
        customFields: { [a]: 'private value' },
      }).expect(201);
      const merged = await post(
        t.cookie.boss,
        `/candidates/${keep.body.id}/merge`,
        { loserId: dupe.body.id, reason: 'Same person' },
      ).expect(201);
      const before = await prisma.candidateMerge.findUniqueOrThrow({
        where: { id: merged.body.id },
      });
      expect(before.moved).toMatchObject({
        customFields: { [a]: 'private value' },
      });
      const erasure = await post(
        t.cookie.rec,
        `/candidates/${keep.body.id}/privacy-requests`,
        { kind: 'ERASURE' },
      ).expect(201);
      await post(
        t.cookie.boss,
        `/privacy/requests/${erasure.body.id}/complete`,
        { note: 'Erased' },
      ).expect(200);
      const after = await prisma.candidateMerge.findUniqueOrThrow({
        where: { id: merged.body.id },
      });
      expect(after.moved).not.toHaveProperty('customFields');
    });

    it('lists the values in an access export, archived fields included, and erases them', async () => {
      const t = await team();
      const a = await field(t.cookie.boss, 'Export text', 'TEXT');
      const b = await field(t.cookie.boss, 'Export flag', 'BOOLEAN');
      const created = await newCandidate(t.cookie.rec, {
        customFields: { [a]: 'Hindi', [b]: true },
      }).expect(201);
      await post(t.cookie.boss, `/candidate-fields/${b}/archive`).expect(200);
      const access = await post(
        t.cookie.rec,
        `/candidates/${created.body.id}/privacy-requests`,
        { kind: 'ACCESS' },
      ).expect(201);
      const out = await get(
        t.cookie.boss,
        `/privacy/requests/${access.body.id}/export`,
      ).expect(200);
      expect(out.body.customFields).toEqual([
        { label: `Export text ${tag}`, value: 'Hindi' },
        { label: `Export flag ${tag}`, value: 'Yes' },
      ]);
      await post(
        t.cookie.boss,
        `/privacy/requests/${access.body.id}/complete`,
        { note: 'Sent' },
      ).expect(200);
      const erasure = await post(
        t.cookie.rec,
        `/candidates/${created.body.id}/privacy-requests`,
        { kind: 'ERASURE' },
      ).expect(201);
      await post(
        t.cookie.boss,
        `/privacy/requests/${erasure.body.id}/complete`,
        { note: 'Erased' },
      ).expect(200);
      const row = await prisma.candidate.findUniqueOrThrow({
        where: { id: created.body.id },
        select: { customFields: true },
      });
      expect(row.customFields).toEqual({});
    });
  });

  // T-990 (F-112, D-945): per-role visibility and required-at-submission.
  describe('visibility and required at submission', () => {
    it('hides a field from a role: not listed, value stripped, writes refused, not offered as a report column', async () => {
      const t = await team();
      const id = await field(t.cookie.boss, 'Salary slip seen', 'BOOLEAN', {
        hiddenFromRoles: ['RECRUITER'],
      });
      const created = await newCandidate(t.cookie.boss, {
        customFields: { [id]: true },
      }).expect(201);
      expect(created.body.customFields[id]).toBe(true);
      const owner = await get(
        t.cookie.boss,
        '/candidate-fields?pageSize=100',
      ).expect(200);
      expect(
        owner.body.items.find((f: { id: string }) => f.id === id)
          .hiddenFromRoles,
      ).toEqual(['RECRUITER']);
      // The Recruiter's own list omits it; the Manager still sees it.
      const rec = await get(
        t.cookie.rec,
        '/candidate-fields?pageSize=100',
      ).expect(200);
      expect(rec.body.items.some((f: { id: string }) => f.id === id)).toBe(
        false,
      );
      const mgr = await get(
        t.cookie.manager,
        '/candidate-fields?pageSize=100',
      ).expect(200);
      const seen = mgr.body.items.find((f: { id: string }) => f.id === id);
      expect(seen.hiddenFromRoles).toEqual([]);
      // A candidate the Recruiter owns: the value is stripped for them, kept for the Owner.
      const recCand = await newCandidate(t.cookie.rec).expect(201);
      await prisma.candidate.update({
        where: { id: recCand.body.id },
        data: { customFields: { [id]: true } },
      });
      const one = await get(
        t.cookie.rec,
        `/candidates/${recCand.body.id}`,
      ).expect(200);
      expect(one.body.customFields).toEqual({});
      const list = await get(t.cookie.rec, '/candidates').expect(200);
      for (const c of list.body.items)
        expect(c.customFields[id]).toBeUndefined();
      const asBoss = await get(
        t.cookie.boss,
        `/candidates/${recCand.body.id}`,
      ).expect(200);
      expect(asBoss.body.customFields[id]).toBe(true);
      // The Recruiter cannot write it, filter or sort by it.
      await patch(t.cookie.rec, `/candidates/${recCand.body.id}`, {
        customFields: { [id]: false },
      }).expect(400);
      await get(
        t.cookie.rec,
        `/candidates?customField=${id}&customValue=true`,
      ).expect(400);
      await get(t.cookie.rec, `/candidates?sortField=${id}`).expect(400);
      const row = await prisma.candidate.findUniqueOrThrow({
        where: { id: recCand.body.id },
        select: { customFields: true },
      });
      expect(row.customFields).toEqual({ [id]: true });
      // Showing it again returns it to the Recruiter.
      await patch(t.cookie.boss, `/candidate-fields/${id}`, {
        hiddenFromRoles: [],
      }).expect(200);
      const back = await get(
        t.cookie.rec,
        `/candidates/${recCand.body.id}`,
      ).expect(200);
      expect(back.body.customFields[id]).toBe(true);
    });

    it('refuses an unknown role, Owner as a hidden role, and hiding a required field', async () => {
      const t = await team();
      await post(t.cookie.boss, '/candidate-fields', {
        label: `Bad ${tag}`,
        type: 'TEXT',
        hiddenFromRoles: ['BOSS'],
      }).expect(400);
      await post(t.cookie.boss, '/candidate-fields', {
        label: `Bad2 ${tag}`,
        type: 'TEXT',
        hiddenFromRoles: ['RECRUITER'],
        requiredAtSubmission: true,
      }).expect(400);
      const id = await field(t.cookie.boss, 'Plain', 'TEXT', {
        hiddenFromRoles: ['TL'],
      });
      const res = await patch(t.cookie.boss, `/candidate-fields/${id}`, {
        requiredAtSubmission: true,
      }).expect(400);
      expect(res.body.message).toBe(
        'A field that is required at submission cannot be hidden from anyone.',
      );
    });

    it('blocks a submission until a required field is filled, with the API sentence', async () => {
      const t = await team();
      const client = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
          managerId: t.manager.id,
          createdById: t.boss.id,
        },
        select: { id: true },
      });
      const requirement = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Telecaller ${randomUUID().slice(0, 8)}`,
          createdById: t.manager.id,
          assignments: {
            create: { userId: t.rec.id, assignedById: t.manager.id },
          },
        },
        select: { id: true },
      });
      const cand = await newCandidate(t.cookie.rec).expect(201);
      const id = await field(t.cookie.boss, 'Notice reason', 'TEXT', {
        requiredAtSubmission: true,
      });
      const body = { candidateId: cand.body.id, requirementId: requirement.id };
      try {
        await logInterested(prisma, body.candidateId);
        const blocked = await post(t.cookie.rec, '/submissions', body).expect(
          400,
        );
        expect(blocked.body.message).toBe(
          `Fill in Notice reason ${tag} on the candidate before submitting.`,
        );
        await patch(t.cookie.rec, `/candidates/${cand.body.id}`, {
          customFields: { [id]: 'Relocating' },
        }).expect(200);
        await logInterested(prisma, body.candidateId);
        await post(t.cookie.rec, '/submissions', body).expect(201);
      } finally {
        // Never leave a required field behind: it would block other specs' submissions.
        await prisma.candidateField.update({
          where: { id },
          data: { archivedAt: new Date() },
        });
      }
    });
  });
});
