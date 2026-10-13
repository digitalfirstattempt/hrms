import { randomInt, randomUUID } from 'node:crypto';
import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { Roles } from './../src/auth/roles.decorator.js';
import {
  candidateScope,
  clientScope,
  submissionScope,
} from './../src/common/data-scope.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

/** A random Indian mobile number in its stored form (10 digits, D-025, CHECK candidates_phone_mobile). */
function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** Test-only route. Declared here, not in AppModule, so openapi.json does not change. */
@Controller('roles-probe')
class RolesProbeController {
  @Get()
  @Roles('BOSS', 'MANAGER')
  managersOnly() {
    return { ok: true };
  }
}

describe('Roles and data scope (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];
  const clientIds: string[] = [];
  const candidateIds: string[] = [];

  async function createDeepa(role: Role, reportsToId: string | null = null) {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        reportsToId,
      },
      select: { id: true, email: true, role: true, reportsToId: true },
    });
    userIds.push(user.id);
    return user;
  }

  /** Signs in as a new user with this role and returns the `fa_session=...` cookie. */
  async function sessionAs(role: Role) {
    const user = await createDeepa(role);
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [RolesProbeController],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listen on 127.0.0.1 ourselves (T-025). Otherwise supertest listens on `::` port 0 per
    // request and calls 127.0.0.1; macOS can hand out a port another process holds on
    // 127.0.0.1, and that process answers instead (a stray 400).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { requirement: { clientId: { in: clientIds } } },
    });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    // Reports first: reportsToId points at their TL.
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('@Roles', () => {
    it.each<[Role, number]>([
      ['RECRUITER', 403],
      ['TL', 403],
      ['ACCOUNTS', 403],
      ['MANAGER', 200],
      ['BOSS', 200],
    ])('%s on a BOSS/MANAGER route gets %i', async (role, status) => {
      const cookie = await sessionAs(role);
      const res = await request(app.getHttpServer())
        .get('/api/v1/roles-probe')
        .set('Cookie', cookie)
        .expect(status);
      if (status === 403) {
        expect(res.body.message).toBe('You do not have permission to do this.');
      }
    });

    it('no session gets 401', () => {
      return request(app.getHttpServer())
        .get('/api/v1/roles-probe')
        .expect(401);
    });
  });

  describe('data scope against real rows', () => {
    it('a TL sees their team; a Manager sees their clients', async () => {
      const boss = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER');
      const otherManager = await createDeepa('MANAGER');
      const tl = await createDeepa('TL');
      const teamRecruiter = await createDeepa('RECRUITER', tl.id);
      const outsider = await createDeepa('RECRUITER');

      const ownClient = await prisma.client.create({
        data: {
          name: 'Deepa Client A',
          managerId: manager.id,
          createdById: boss.id,
        },
      });
      const otherClient = await prisma.client.create({
        data: {
          name: 'Deepa Client B',
          managerId: otherManager.id,
          createdById: boss.id,
        },
      });
      clientIds.push(ownClient.id, otherClient.id);

      const teamReq = await prisma.requirement.create({
        data: {
          clientId: ownClient.id,
          title: 'Deepa role A',
          createdById: boss.id,
          assignments: {
            create: { userId: teamRecruiter.id, assignedById: boss.id },
          },
        },
      });
      const otherReq = await prisma.requirement.create({
        data: {
          clientId: otherClient.id,
          title: 'Deepa role B',
          createdById: boss.id,
          assignments: {
            create: { userId: outsider.id, assignedById: boss.id },
          },
        },
      });

      async function candidateWithSubmission(
        ownerId: string,
        requirementId: string,
      ) {
        const candidate = await prisma.candidate.create({
          data: {
            name: 'Deepa',
            phone: randomPhone(),
            ownerId,
            submissions: { create: { requirementId, ownerId } },
          },
          select: { id: true, submissions: { select: { id: true } } },
        });
        candidateIds.push(candidate.id);
        return candidate;
      }
      const teamCand = await candidateWithSubmission(
        teamRecruiter.id,
        teamReq.id,
      );
      const otherCand = await candidateWithSubmission(outsider.id, otherReq.id);
      const teamRows = {
        clients: [ownClient.id],
        candidates: [teamCand.id],
        submissions: [teamCand.submissions[0].id],
      };

      const visible = async (user: {
        id: string;
        role: Role;
        reportsToId: string | null;
      }): Promise<Record<string, string[]>> => {
        const only = { in: [...clientIds] };
        const [clients, candidates, submissions] = await Promise.all([
          prisma.client.findMany({
            where: { AND: [clientScope(user), { id: only }] },
            select: { id: true },
          }),
          prisma.candidate.findMany({
            where: {
              AND: [candidateScope(user), { id: { in: [...candidateIds] } }],
            },
            select: { id: true },
          }),
          prisma.submission.findMany({
            where: {
              AND: [submissionScope(user), { requirement: { clientId: only } }],
            },
            select: { id: true },
          }),
        ]);
        return {
          clients: clients.map((r) => r.id),
          candidates: candidates.map((r) => r.id),
          submissions: submissions.map((r) => r.id),
        };
      };

      expect(await visible(tl)).toEqual(teamRows);
      expect(await visible(manager)).toEqual(teamRows);
      expect(await visible(outsider)).toEqual({
        clients: [otherClient.id],
        candidates: [otherCand.id],
        submissions: [otherCand.submissions[0].id],
      });
      const accounts = await createDeepa('ACCOUNTS');
      const accountsRows = await visible(accounts);
      expect(accountsRows.clients.sort()).toEqual([...clientIds].sort());
      expect(accountsRows.candidates).toEqual([]);
      expect(accountsRows.submissions).toEqual([]);
      const bossRows = await visible(boss);
      expect(bossRows.clients.sort()).toEqual([...clientIds].sort());
      expect(bossRows.submissions).toHaveLength(2);
    });
  });
});
