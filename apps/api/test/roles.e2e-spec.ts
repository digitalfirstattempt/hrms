import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt } from 'node:crypto';
import { Controller, Get, INestApplication } from '@nestjs/common';
import type { Role } from '@fa/shared';
import request from 'supertest';
import { Roles } from './../src/auth/roles.decorator.js';
import {
  candidateScope,
  clientScope,
  submissionScope,
} from './../src/common/data-scope.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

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
  const clientIds: string[] = [];
  const candidateIds: string[] = [];

  /** Signs in as a new user with this role and returns the `fa_session=...` cookie. */
  async function sessionAs(role: Role) {
    return sessionFor(await createDeepa(role));
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      controllers: [RolesProbeController],
    }));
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
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa Client A',
          managerId: manager.id,
          createdById: boss.id,
        },
      });
      const otherClient = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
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
            agencyId: BOOTSTRAP_AGENCY_ID,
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
        agencyId: string;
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
