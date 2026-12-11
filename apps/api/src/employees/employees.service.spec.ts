import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  buildOrgTree,
  employeeSelect,
  EmployeesService,
  ORG_TREE_MAX,
  reportingLineError,
  shiftData,
  type LineManager,
} from './employees.service.js';
import type { PresenceService } from '../presence/presence.service.js';
import { notifyActivity } from '../common/activity-notice.js';

vi.mock('../common/activity-notice.js', () => ({ notifyActivity: vi.fn() }));

/** The directory's presence is covered in `presence.service.spec.ts`; these specs need none. */
const noLimits = {
  assertWithin: vi.fn().mockResolvedValue(undefined),
  branchInUse: vi.fn().mockResolvedValue(true),
} as unknown as LimitsService;

const noPresence = {
  statuses: vi.fn().mockResolvedValue(new Map()),
} as unknown as PresenceService;

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const manager = (role: Role, archived = false): LineManager => ({
  id: id(9),
  role,
  archivedAt: archived ? new Date() : null,
});

describe('reportingLineError', () => {
  it.each<[Role, Role]>([
    ['MANAGER', 'BOSS'],
    ['TL', 'MANAGER'],
    ['RECRUITER', 'TL'],
    ['ACCOUNTS', 'MANAGER'],
  ])('a %s may report to a %s', (role, managerRole) => {
    expect(reportingLineError({ role }, manager(managerRole), [])).toBeNull();
  });

  it('the Owner reports to no one', () => {
    expect(reportingLineError({ role: 'BOSS' }, null, [])).toBeNull();
    expect(reportingLineError({ role: 'BOSS' }, manager('BOSS'), [])).toBe(
      'The Owner reports to no one.',
    );
  });

  it('everyone else needs a manager of the role above them', () => {
    expect(reportingLineError({ role: 'RECRUITER' }, null, [])).toBe(
      'A Recruiter must report to a Team Lead.',
    );
    expect(
      reportingLineError({ role: 'RECRUITER' }, manager('MANAGER'), []),
    ).toBe('A Recruiter must report to a Team Lead.');
    expect(reportingLineError({ role: 'TL' }, manager('TL'), [])).toBe(
      'A Team Lead must report to a Manager.',
    );
  });

  it('rejects an archived manager', () => {
    expect(
      reportingLineError({ role: 'RECRUITER' }, manager('TL', true), []),
    ).toBe('That reporting manager has been archived. Choose someone active.');
  });

  it('rejects reporting to yourself or to someone below you', () => {
    const loop =
      "Someone can't report to themselves or to one of their own reports.";
    expect(
      reportingLineError(
        {
          id: id(9),
          role: 'TL',
        },
        manager('MANAGER'),
        [],
      ),
    ).toBe(loop);
    expect(
      reportingLineError(
        {
          id: id(1),
          role: 'TL',
        },
        manager('MANAGER'),
        [id(5), id(1)],
      ),
    ).toBe(loop);
  });
});

describe('shiftData (T-106)', () => {
  it('leaves the shift alone when both times are left out', () => {
    expect(shiftData({})).toEqual({});
  });

  it('stores HH:MM as minutes after midnight, overnight included', () => {
    expect(shiftData({ shiftStart: '09:30', shiftEnd: '18:00' })).toEqual({
      shiftStartMinute: 570,
      shiftEndMinute: 1080,
    });
    expect(shiftData({ shiftStart: '22:00', shiftEnd: '06:00' })).toEqual({
      shiftStartMinute: 1320,
      shiftEndMinute: 360,
    });
  });

  it('clears both when both are null', () => {
    expect(shiftData({ shiftStart: null, shiftEnd: null })).toEqual({
      shiftStartMinute: null,
      shiftEndMinute: null,
    });
  });

  it('refuses one time without the other', () => {
    expect(() => shiftData({ shiftStart: '09:30' })).toThrow(
      BadRequestException,
    );
    expect(() => shiftData({ shiftStart: null, shiftEnd: '18:00' })).toThrow(
      'Enter both the shift start and end times, or leave both empty.',
    );
  });

  it('refuses a shift that starts and ends at the same time', () => {
    expect(() => shiftData({ shiftStart: '09:00', shiftEnd: '09:00' })).toThrow(
      "A shift can't start and end at the same time.",
    );
  });
});

describe('buildOrgTree', () => {
  const row = (
    n: number,
    name: string,
    role: Role,
    reportsTo: number | null,
  ) => ({
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(n),
    name,
    role,
    designation: null,
    reportsToId: reportsTo === null ? null : id(reportsTo),
  });

  it('nests people under their manager, siblings by role then name', () => {
    const tree = buildOrgTree([
      row(4, 'Deepa R2', 'RECRUITER', 3),
      row(2, 'Deepa M', 'MANAGER', 1),
      row(5, 'Deepa Acc', 'ACCOUNTS', 2),
      row(3, 'Deepa TL', 'TL', 2),
      row(6, 'Deepa R1', 'RECRUITER', 3),
      row(1, 'Deepa O', 'BOSS', null),
    ]);
    const shape = (nodes: ReturnType<typeof buildOrgTree>): unknown =>
      nodes.map((n) => ({ [n.name]: shape(n.reports) }));
    expect(shape(tree)).toEqual([
      {
        'Deepa O': [
          {
            'Deepa M': [
              { 'Deepa TL': [{ 'Deepa R1': [] }, { 'Deepa R2': [] }] },
              { 'Deepa Acc': [] },
            ],
          },
        ],
      },
    ]);
  });

  it('makes someone whose manager is not listed (archived) a root', () => {
    const tree = buildOrgTree([
      row(1, 'Deepa O', 'BOSS', null),
      row(4, 'Deepa R', 'RECRUITER', 99),
    ]);
    expect(tree.map((n) => n.name)).toEqual(['Deepa O', 'Deepa R']);
  });
});

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.0',
  });

describe('EmployeesService rules', () => {
  const BOSS = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(1),
    role: 'BOSS' as const,
  };
  const MANAGER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(2),
    role: 'MANAGER' as const,
  };
  let findFirst: ReturnType<typeof vi.fn>;
  let vendorLoginFind: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let count: ReturnType<typeof vi.fn>;
  let clientCount: ReturnType<typeof vi.fn>;
  let vendorCount: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let logMany: ReturnType<typeof vi.fn>;
  let logOne: ReturnType<typeof vi.fn>;
  let service: EmployeesService;

  const newRecruiter = {
    name: 'Deepa',
    email: 'deepa@example.test',
    password: 'long-enough',
    role: 'RECRUITER' as const,
    reportsToId: id(3),
    employeeType: 'FULL_TIME' as const,
    paymentFrequency: 'MONTHLY' as const,
  };

  beforeEach(() => {
    findFirst = vi.fn();
    vendorLoginFind = vi.fn().mockResolvedValue(null);
    create = vi.fn().mockResolvedValue({
      id: id(10),
      joiningDate: null,
      archivedAt: null,
    });
    update = vi.fn().mockResolvedValue({
      id: id(10),
      joiningDate: null,
      archivedAt: null,
    });
    count = vi.fn().mockResolvedValue(0);
    clientCount = vi.fn().mockResolvedValue(0);
    vendorCount = vi.fn().mockResolvedValue(0);
    queryRaw = vi.fn();
    logMany = vi.fn();
    logOne = vi.fn();
    const tx = {
      user: { update, count, create },
      client: { count: clientCount },
      vendor: { count: vendorCount },
      userChange: { createMany: logMany, create: logOne },
      $queryRaw: queryRaw,
    };
    const prisma = {
      user: { findFirst, create, update, count },
      vendorUser: { findUnique: vendorLoginFind },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    } as unknown as PrismaService;
    service = new EmployeesService(
      prisma,
      {
        get: vi.fn(),
      } as unknown as AppSettingsService,
      noPresence,
      noLimits,
    );
  });

  it.each<Role>(['BOSS', 'MANAGER', 'ACCOUNTS'])(
    'a Manager cannot create a %s',
    async (role) => {
      await expect(
        service.create(MANAGER, { ...newRecruiter, role }),
      ).rejects.toThrow(ForbiddenException);
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('rejects an email already in use', async () => {
    findFirst.mockResolvedValueOnce({ id: id(7) });
    await expect(service.create(BOSS, newRecruiter)).rejects.toThrow(
      ConflictException,
    );
  });

  it('rejects an email that is a vendor portal login, on create and on edit (T-706)', async () => {
    const sentence = new ConflictException(
      'This email is already a vendor portal login. Use a different email for the staff member.',
    );
    findFirst.mockResolvedValueOnce(null);
    vendorLoginFind.mockResolvedValueOnce({ id: id(8) });
    await expect(service.create(BOSS, newRecruiter)).rejects.toThrow(sentence);
    expect(vendorLoginFind).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: newRecruiter.email } }),
    );
    expect(create).not.toHaveBeenCalled();

    findFirst
      .mockResolvedValueOnce({
        id: id(5),
        role: 'RECRUITER',
        reportsToId: id(3),
        _count: { reports: 0, managedClients: 0, ownedVendors: 0 },
      })
      .mockResolvedValueOnce(null);
    vendorLoginFind.mockResolvedValueOnce({ id: id(8) });
    await expect(
      service.update(BOSS, id(5), { email: 'agency@example.test' }),
    ).rejects.toThrow(sentence);
    expect(update).not.toHaveBeenCalled();
  });

  it("looks up a Manager's chosen manager inside their own chain", async () => {
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(service.create(MANAGER, newRecruiter)).rejects.toThrow(
      new BadRequestException(
        'Choose yourself or one of your own team leads as the reporting manager.',
      ),
    );
    expect(findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(3) },
            {
              OR: [
                { id: MANAGER.id },
                {
                  role: { in: ['TL', 'RECRUITER'] },
                  OR: [
                    { reportsToId: MANAGER.id },
                    { reportsTo: { reportsToId: MANAGER.id } },
                  ],
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it('creates with a hashed password, never the plain one', async () => {
    findFirst
      .mockResolvedValueOnce(null) // email free
      .mockResolvedValueOnce({ ...manager('TL'), reportsToId: id(2) })
      .mockResolvedValueOnce({ reportsToId: id(1) })
      .mockResolvedValueOnce({ reportsToId: null });
    await service.create(BOSS, newRecruiter);
    const { data } = create.mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    expect(data).not.toHaveProperty('password');
    expect(String(data.passwordHash)).toMatch(/^\$argon2id\$/);
  });

  it('tells the Owners and the new reporting manager, never the caller, of the new person (T-2452)', async () => {
    vi.mocked(notifyActivity).mockClear();
    findFirst
      .mockResolvedValueOnce(null) // email free
      .mockResolvedValueOnce({ ...manager('TL'), reportsToId: id(2) })
      .mockResolvedValueOnce({ reportsToId: id(1) })
      .mockResolvedValueOnce({ reportsToId: null });
    await service.create(BOSS, newRecruiter);
    expect(notifyActivity).toHaveBeenCalledTimes(1);
    const [, actor, notice] = vi.mocked(notifyActivity).mock.calls[0]!;
    expect(actor).toBe(BOSS);
    expect(notice).toMatchObject({
      kind: 'EMPLOYEE_CREATED',
      userIds: [newRecruiter.reportsToId],
    });
    expect(notice.message('Tina')).toMatch(/^Tina added .+ as /);
  });

  it('tells nobody when the email race is lost (T-2452)', async () => {
    vi.mocked(notifyActivity).mockClear();
    findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...manager('TL'), reportsToId: id(2) })
      .mockResolvedValueOnce({ reportsToId: id(1) })
      .mockResolvedValueOnce({ reportsToId: null });
    create.mockRejectedValueOnce(uniqueViolation());
    await expect(service.create(BOSS, newRecruiter)).rejects.toThrow();
    expect(notifyActivity).not.toHaveBeenCalled();
  });

  it('loses an email race on create with the same clear 409', async () => {
    findFirst
      .mockResolvedValueOnce(null) // email free
      .mockResolvedValueOnce({ ...manager('TL'), reportsToId: id(2) })
      .mockResolvedValueOnce({ reportsToId: id(1) })
      .mockResolvedValueOnce({ reportsToId: null });
    create.mockRejectedValueOnce(uniqueViolation());
    await expect(service.create(BOSS, newRecruiter)).rejects.toThrow(
      new ConflictException('Someone with this email already exists.'),
    );
  });

  it('loses an email race on update with the same clear 409', async () => {
    findFirst
      .mockResolvedValueOnce({
        id: id(5),
        role: 'RECRUITER',
        reportsToId: id(3),
        _count: { reports: 0, managedClients: 0, ownedVendors: 0 },
      })
      .mockResolvedValueOnce(null); // email free
    update.mockRejectedValueOnce(uniqueViolation());
    await expect(
      service.update(BOSS, id(5), { email: 'deepa@example.test' }),
    ).rejects.toThrow(
      new ConflictException('Someone with this email already exists.'),
    );
  });

  it('an edit outside the scope is a 404', async () => {
    findFirst.mockResolvedValueOnce(null);
    await expect(
      service.update(MANAGER, id(5), { name: 'Deepa' }),
    ).rejects.toThrow(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });

  it('nobody changes their own role or reporting line', async () => {
    findFirst.mockResolvedValueOnce({
      id: BOSS.id,
      role: 'BOSS',
      reportsToId: null,
      _count: { reports: 0, managedClients: 0, ownedVendors: 0 },
    });
    await expect(
      service.update(BOSS, BOSS.id, { role: 'MANAGER' }),
    ).rejects.toThrow(
      new BadRequestException(
        "You can't change your own role or reporting line.",
      ),
    );
  });

  it('a role change needs the person to have no active reports', async () => {
    findFirst.mockResolvedValueOnce({
      id: id(3),
      role: 'TL',
      reportsToId: id(2),
      _count: { reports: 2 },
    });
    await expect(
      service.update(BOSS, id(3), { role: 'RECRUITER' }),
    ).rejects.toThrow(BadRequestException);
  });

  it("reads a person's change log only inside `userEditScope`, archived people too (T-450)", async () => {
    findFirst.mockResolvedValueOnce(null);
    await expect(
      service.changes(MANAGER, id(5), { page: 1, pageSize: 20 }),
    ).rejects.toThrow(new NotFoundException('This person was not found.'));
    // No `archivedAt` filter: an archived person in the chain keeps their history.
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(5) },
            {
              role: { in: ['TL', 'RECRUITER'] },
              OR: [
                { reportsToId: MANAGER.id },
                { reportsTo: { reportsToId: MANAGER.id } },
              ],
            },
          ],
        },
      }),
    );
  });

  describe('change log (T-414, D-060)', () => {
    const person = (role: Role, reportsToId: string | null) => ({
      id: id(5),
      role,
      reportsToId,
      _count: { reports: 0, managedClients: 0, ownedVendors: 0 },
    });

    it('a move writes one REPORTING_LINE row from the locked line to the new one', async () => {
      findFirst
        .mockResolvedValueOnce(person('RECRUITER', id(3)))
        .mockResolvedValueOnce({
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(4),
          role: 'TL',
          archivedAt: null,
          reportsToId: id(2),
        })
        .mockResolvedValueOnce({ reportsToId: id(1) })
        .mockResolvedValueOnce({ reportsToId: null });
      queryRaw.mockResolvedValueOnce([
        { role: 'RECRUITER', reportsToId: id(3) },
      ]);
      await service.update(BOSS, id(5), { reportsToId: id(4) });
      expect(logMany).toHaveBeenCalledWith({
        data: [
          {
            userId: id(5),
            kind: 'REPORTING_LINE',
            fromReportsToId: id(3),
            toReportsToId: id(4),
            changedById: BOSS.id,
          },
        ],
      });
    });

    it('writes nothing for an edit that changes neither role nor line', async () => {
      findFirst.mockResolvedValueOnce(person('RECRUITER', id(3)));
      await service.update(BOSS, id(5), { designation: 'Deepa' });
      expect(update).toHaveBeenCalled();
      expect(queryRaw).not.toHaveBeenCalled();
      expect(logMany).not.toHaveBeenCalled();
    });

    it('409s and writes nothing when the line moved since it was read', async () => {
      findFirst
        .mockResolvedValueOnce(person('RECRUITER', id(3)))
        .mockResolvedValueOnce({
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(4),
          role: 'TL',
          archivedAt: null,
          reportsToId: id(2),
        })
        .mockResolvedValueOnce({ reportsToId: id(1) })
        .mockResolvedValueOnce({ reportsToId: null });
      queryRaw.mockResolvedValueOnce([
        { role: 'RECRUITER', reportsToId: id(9) },
      ]);
      await expect(
        service.update(BOSS, id(5), { reportsToId: id(4) }),
      ).rejects.toThrow(ConflictException);
      expect(update).not.toHaveBeenCalled();
      expect(logMany).not.toHaveBeenCalled();
    });

    it('an archive writes one ARCHIVE row', async () => {
      findFirst.mockResolvedValueOnce(person('RECRUITER', id(3)));
      queryRaw.mockResolvedValueOnce([
        { role: 'RECRUITER', reportsToId: id(3) },
      ]);
      await service.archive(BOSS, id(5));
      expect(logOne).toHaveBeenCalledWith({
        data: { userId: id(5), kind: 'ARCHIVE', changedById: BOSS.id },
      });
    });

    it('an archive of the last platform admin is 409 and writes nothing (T-1610)', async () => {
      findFirst.mockResolvedValueOnce(person('BOSS', id(3)));
      count.mockResolvedValueOnce(1); // is a platform admin
      queryRaw.mockResolvedValueOnce([{ id: id(5) }]); // the only active admin
      await expect(service.archive(BOSS, id(5))).rejects.toThrow(
        ConflictException,
      );
      expect(update).not.toHaveBeenCalled();
      expect(logOne).not.toHaveBeenCalled();
    });

    it('an archive refuses, and logs nothing, when a report arrived since the check', async () => {
      findFirst.mockResolvedValueOnce(person('TL', id(2)));
      queryRaw.mockResolvedValueOnce([{ role: 'TL', reportsToId: id(2) }]);
      count.mockResolvedValueOnce(0); // not a platform admin
      count.mockResolvedValueOnce(1);
      await expect(service.archive(BOSS, id(5))).rejects.toThrow(
        BadRequestException,
      );
      expect(update).not.toHaveBeenCalled();
      expect(logOne).not.toHaveBeenCalled();
    });
  });

  describe('owners of active clients and vendors (T-711)', () => {
    const person = (
      role: Role,
      owned: { managedClients?: number; ownedVendors?: number } = {},
    ) => ({
      id: id(5),
      role,
      reportsToId: id(1),
      _count: {
        reports: 0,
        managedClients: owned.managedClients ?? 0,
        ownedVendors: owned.ownedVendors ?? 0,
      },
    });
    const SENTENCE =
      "Give this person's clients and vendors to someone else first, then try again.";

    it('counts only active clients and vendors', async () => {
      findFirst.mockResolvedValueOnce(person('MANAGER'));
      queryRaw.mockResolvedValueOnce([{ role: 'MANAGER', reportsToId: id(1) }]);
      await service.archive(BOSS, id(5));
      expect(findFirst.mock.calls[0][0].select._count.select).toEqual({
        reports: { where: { archivedAt: null } },
        managedClients: { where: { archivedAt: null } },
        ownedVendors: { where: { archivedAt: null } },
      });
    });

    it('an archive is refused while the person manages an active client', async () => {
      findFirst.mockResolvedValueOnce(person('MANAGER', { managedClients: 1 }));
      await expect(service.archive(BOSS, id(5))).rejects.toThrow(
        new BadRequestException(SENTENCE),
      );
      expect(update).not.toHaveBeenCalled();
      expect(logOne).not.toHaveBeenCalled();
    });

    it('an archive is refused while the person owns an active vendor', async () => {
      findFirst.mockResolvedValueOnce(person('MANAGER', { ownedVendors: 2 }));
      await expect(service.archive(BOSS, id(5))).rejects.toThrow(
        new BadRequestException(SENTENCE),
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('an archive goes through when every owned client and vendor is archived', async () => {
      // Archived ones are not counted by the `_count` filter, so the person looks like they own none.
      findFirst.mockResolvedValueOnce(person('MANAGER'));
      queryRaw.mockResolvedValueOnce([{ role: 'MANAGER', reportsToId: id(1) }]);
      await service.archive(BOSS, id(5));
      expect(update).toHaveBeenCalledOnce();
      expect(clientCount).toHaveBeenCalledWith({
        where: { managerId: id(5), archivedAt: null },
      });
      expect(vendorCount).toHaveBeenCalledWith({
        where: { ownerId: id(5), archivedAt: null },
      });
      expect(logOne).toHaveBeenCalledOnce();
    });

    it('an archive refuses, and logs nothing, when a client arrived since the check', async () => {
      findFirst.mockResolvedValueOnce(person('MANAGER'));
      queryRaw.mockResolvedValueOnce([{ role: 'MANAGER', reportsToId: id(1) }]);
      clientCount.mockResolvedValueOnce(1);
      await expect(service.archive(BOSS, id(5))).rejects.toThrow(
        new BadRequestException(SENTENCE),
      );
      expect(update).not.toHaveBeenCalled();
      expect(logOne).not.toHaveBeenCalled();
    });

    it('an archive refuses when a vendor arrived since the check', async () => {
      findFirst.mockResolvedValueOnce(person('MANAGER'));
      queryRaw.mockResolvedValueOnce([{ role: 'MANAGER', reportsToId: id(1) }]);
      vendorCount.mockResolvedValueOnce(1);
      await expect(service.archive(BOSS, id(5))).rejects.toThrow(
        BadRequestException,
      );
      expect(update).not.toHaveBeenCalled();
    });

    it.each([
      ['client', { managedClients: 1 }],
      ['vendor', { ownedVendors: 1 }],
    ])(
      'a role change is refused while the person owns an active %s',
      async (_name, owned) => {
        findFirst.mockResolvedValueOnce(person('MANAGER', owned));
        await expect(
          service.update(BOSS, id(5), { role: 'TL' }),
        ).rejects.toThrow(new BadRequestException(SENTENCE));
        expect(update).not.toHaveBeenCalled();
        expect(logMany).not.toHaveBeenCalled();
      },
    );

    it('a role change refuses when a vendor arrived since the check', async () => {
      findFirst
        .mockResolvedValueOnce(person('MANAGER'))
        .mockResolvedValueOnce({
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(1),
          role: 'MANAGER',
          archivedAt: null,
          reportsToId: id(9),
        })
        .mockResolvedValueOnce({ reportsToId: null });
      queryRaw.mockResolvedValueOnce([{ role: 'MANAGER', reportsToId: id(1) }]);
      vendorCount.mockResolvedValueOnce(1);
      await expect(
        service.update(BOSS, id(5), { role: 'ACCOUNTS' }),
      ).rejects.toThrow(new BadRequestException(SENTENCE));
      expect(update).not.toHaveBeenCalled();
      expect(logMany).not.toHaveBeenCalled();
    });

    it('a profile edit or a move that keeps the role is allowed for an owner', async () => {
      findFirst.mockResolvedValueOnce(
        person('MANAGER', { managedClients: 3, ownedVendors: 1 }),
      );
      await service.update(BOSS, id(5), { name: 'Deepa' });
      expect(update).toHaveBeenCalledOnce();
      expect(clientCount).not.toHaveBeenCalled();
      expect(vendorCount).not.toHaveBeenCalled();
    });
  });

  it('cannot archive yourself or someone with reports', async () => {
    findFirst.mockResolvedValueOnce({
      id: BOSS.id,
      role: 'BOSS',
      reportsToId: null,
      _count: { reports: 0, managedClients: 0, ownedVendors: 0 },
    });
    await expect(service.archive(BOSS, BOSS.id)).rejects.toThrow(
      "You can't archive yourself.",
    );
    findFirst.mockResolvedValueOnce({
      id: id(3),
      role: 'TL',
      reportsToId: id(2),
      _count: { reports: 1 },
    });
    await expect(service.archive(BOSS, id(3))).rejects.toThrow(
      BadRequestException,
    );
    expect(update).not.toHaveBeenCalled();
  });
});

describe('EmployeesService.list archived filter (T-451)', () => {
  const run = async (
    caller: {
      agencyId: '00000000-0000-4000-8000-000000000001';
      id: string;
      role: Role;
    },
    archived?: boolean,
  ) => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = {
      user: { findMany, count: vi.fn().mockResolvedValue(0) },
      $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    } as unknown as PrismaService;
    const service = new EmployeesService(
      prisma,
      {
        get: vi.fn(),
      } as unknown as AppSettingsService,
      noPresence,
      noLimits,
    );
    await service.list(caller, { page: 1, pageSize: 10, archived });
    const [args] = findMany.mock.calls[0] as [{ where: { AND: unknown[] } }];
    return args.where.AND;
  };

  it('lists only active people by default', async () => {
    expect(
      await run({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(1),
        role: 'BOSS',
      }),
    ).toEqual([
      { archivedAt: null },
      { agencyId: '00000000-0000-4000-8000-000000000001' },
    ]);
    expect(
      await run(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(1),
          role: 'BOSS',
        },
        false,
      ),
    ).toEqual([
      { archivedAt: null },
      { agencyId: '00000000-0000-4000-8000-000000000001' },
    ]);
  });

  it("lists archived people inside the caller's edit scope with archived=true", async () => {
    expect(
      await run(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: id(1),
          role: 'BOSS',
        },
        true,
      ),
    ).toEqual([
      { archivedAt: { not: null } },
      { agencyId: '00000000-0000-4000-8000-000000000001' },
    ]);
    const manager = await run(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(2),
        role: 'MANAGER',
      },
      true,
    );
    expect(manager[0]).toEqual({ archivedAt: { not: null } });
    expect(manager[1]).toEqual(
      expect.objectContaining({
        OR: [{ reportsToId: id(2) }, { reportsTo: { reportsToId: id(2) } }],
      }),
    );
  });

  it('gives a role with no edit scope a filter that matches nobody', async () => {
    const tl = await run(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(3),
        role: 'TL',
      },
      true,
    );
    expect(tl[0]).toEqual({ archivedAt: { not: null } });
    expect(tl[1]).toEqual({ id: { in: [] } });
  });
});

describe('employeeSelect (T-406)', () => {
  it.each(ROLES)(
    'selects salaryPaise only for the Owner and Accounts: %s',
    (role) => {
      expect(employeeSelect({ role }).salaryPaise).toBe(
        role === 'BOSS' || role === 'ACCOUNTS',
      );
    },
  );

  it('never selects the password hash', () => {
    for (const role of ROLES) {
      expect(employeeSelect({ role })).not.toHaveProperty('passwordHash');
    }
  });
});

describe('EmployeesService.setSalary (T-406)', () => {
  const BOSS = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(1),
    role: 'BOSS' as const,
  };
  const ACCOUNTS = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(2),
    role: 'ACCOUNTS' as const,
  };
  let lockRow: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let logChange: ReturnType<typeof vi.fn>;
  let logNotice: ReturnType<typeof vi.fn>;
  let rule: ReturnType<typeof vi.fn>;
  let service: EmployeesService;

  beforeEach(() => {
    rule = vi.fn().mockResolvedValue('belowManager');
    lockRow = vi.fn();
    update = vi.fn().mockResolvedValue({
      id: id(5),
      joiningDate: null,
      archivedAt: null,
      salaryPaise: 3_500_000,
    });
    logChange = vi.fn();
    logNotice = vi.fn();
    const tx = {
      $queryRaw: lockRow,
      user: { update },
      salaryChange: { create: logChange },
      noticePeriodChange: { create: logNotice },
    };
    const prisma = {
      $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    } as unknown as PrismaService;
    service = new EmployeesService(
      prisma,
      {
        get: rule,
      } as unknown as AppSettingsService,
      noPresence,
      noLimits,
    );
  });

  it('sets the salary and logs who changed it, from and to', async () => {
    lockRow.mockResolvedValueOnce([
      { salaryPaise: 3_000_000, role: 'RECRUITER' },
    ]);
    const res = await service.setSalary(ACCOUNTS, id(5), {
      salaryPaise: 3_500_000,
    });
    expect(res.salaryPaise).toBe(3_500_000);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { salaryPaise: 3_500_000 } }),
    );
    expect(logChange).toHaveBeenCalledWith({
      data: {
        userId: id(5),
        fromPaise: 3_000_000,
        toPaise: 3_500_000,
        changedById: ACCOUNTS.id,
      },
    });
  });

  it('logs a basic-only change, gross unchanged', async () => {
    lockRow.mockResolvedValueOnce([
      {
        salaryPaise: 3_500_000,
        basicSalaryPaise: 1_000_000,
        role: 'RECRUITER',
      },
    ]);
    await service.setSalary(BOSS, id(5), {
      salaryPaise: 3_500_000,
      basicSalaryPaise: 1_500_000,
    });
    expect(logChange).toHaveBeenCalledWith({
      data: {
        userId: id(5),
        fromPaise: 3_500_000,
        toPaise: 3_500_000,
        fromBasicPaise: 1_000_000,
        toBasicPaise: 1_500_000,
        changedById: BOSS.id,
      },
    });
  });

  it('logs nothing when the amount is unchanged', async () => {
    lockRow.mockResolvedValueOnce([
      { salaryPaise: 3_500_000, role: 'RECRUITER' },
    ]);
    await service.setSalary(BOSS, id(5), { salaryPaise: 3_500_000 });
    expect(logChange).not.toHaveBeenCalled();
  });

  it('logs a notice period change, from and to, and nothing when it is unchanged', async () => {
    lockRow.mockResolvedValueOnce([
      { salaryPaise: 3_500_000, noticePeriodDays: 30, role: 'RECRUITER' },
    ]);
    await service.setSalary(BOSS, id(5), {
      salaryPaise: 3_500_000,
      noticePeriodDays: 45,
    });
    expect(logNotice).toHaveBeenCalledWith({
      data: { userId: id(5), fromDays: 30, toDays: 45, changedById: BOSS.id },
    });
    logNotice.mockClear();
    lockRow.mockResolvedValue([
      { salaryPaise: 3_500_000, noticePeriodDays: 45, role: 'RECRUITER' },
    ]);
    await service.setSalary(BOSS, id(5), {
      salaryPaise: 3_500_000,
      noticePeriodDays: 45,
    });
    await service.setSalary(BOSS, id(5), { salaryPaise: 3_500_000 });
    expect(logNotice).not.toHaveBeenCalled();
  });

  it('an archived or unknown person is a 404', async () => {
    lockRow.mockResolvedValueOnce([]);
    await expect(
      service.setSalary(BOSS, id(5), { salaryPaise: 1 }),
    ).rejects.toThrow(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });

  it('Accounts cannot change their own salary; the Owner can', async () => {
    await expect(
      service.setSalary(ACCOUNTS, ACCOUNTS.id, { salaryPaise: 1 }),
    ).rejects.toThrow(
      new BadRequestException("You can't change your own salary."),
    );
    lockRow.mockResolvedValueOnce([{ salaryPaise: null, role: 'BOSS' }]);
    await service.setSalary(BOSS, BOSS.id, { salaryPaise: 1 });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['belowManager', 'BOSS', false],
    ['belowManager', 'MANAGER', false],
    ['belowManager', 'TL', true],
    ['belowManager', 'ACCOUNTS', true],
    ['all', 'BOSS', true],
    ['all', 'MANAGER', true],
    ['none', 'RECRUITER', false],
  ])(
    'with rule %s, Accounts setting a %s salary is allowed: %s',
    async (setting, targetRole, allowed) => {
      rule.mockResolvedValue(setting);
      lockRow.mockResolvedValueOnce([{ salaryPaise: null, role: targetRole }]);
      const call = service.setSalary(ACCOUNTS, id(5), { salaryPaise: 1 });
      if (allowed) {
        await call;
        expect(update).toHaveBeenCalledTimes(1);
      } else {
        await expect(call).rejects.toThrow(ForbiddenException);
        expect(update).not.toHaveBeenCalled();
        expect(logChange).not.toHaveBeenCalled();
      }
    },
  );

  it.each(['belowManager', 'all', 'none'])(
    'the Owner may set a Manager salary with rule %s',
    async (setting) => {
      rule.mockResolvedValue(setting);
      lockRow.mockResolvedValueOnce([{ salaryPaise: null, role: 'MANAGER' }]);
      await service.setSalary(BOSS, id(5), { salaryPaise: 1 });
      expect(update).toHaveBeenCalledTimes(1);
    },
  );
});

describe('EmployeesService.orgTree limit', () => {
  it('is a 422 with a warning, not a 500, past ORG_TREE_MAX people', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const rows = Array.from({ length: ORG_TREE_MAX + 1 }, (_, i) => ({
      id: id(i + 1),
      name: 'Deepa',
      role: 'RECRUITER' as Role,
      designation: null,
      reportsToId: null,
    }));
    const prisma = {
      user: { findMany: vi.fn().mockResolvedValue(rows) },
    } as unknown as PrismaService;
    const service = new EmployeesService(
      prisma,
      {
        get: vi.fn(),
      } as unknown as AppSettingsService,
      noPresence,
      noLimits,
    );

    await expect(
      service.orgTree({
        id: id(1),
        role: 'BOSS',
        agencyId: '00000000-0000-4000-8000-000000000001',
      }),
    ).rejects.toThrow(
      new UnprocessableEntityException(
        'The org tree is too large to show at once.',
      ),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(String(ORG_TREE_MAX)),
    );
    warn.mockRestore();
  });
});

describe('shiftData one-sided input', () => {
  it('refuses a PATCH that sends only one side as null (the other side is left out)', () => {
    const sentence =
      'Enter both the shift start and end times, or leave both empty.';
    expect(() => shiftData({ shiftStart: null })).toThrow(sentence);
    expect(() => shiftData({ shiftEnd: null })).toThrow(sentence);
    expect(() => shiftData({ shiftStart: '', shiftEnd: undefined })).toThrow(
      sentence,
    );
    expect(() =>
      shiftData({ shiftStart: undefined, shiftEnd: '18:00' }),
    ).toThrow(sentence);
  });

  it('clears both for null, null and for empty text on both sides', () => {
    expect(shiftData({ shiftStart: null, shiftEnd: null })).toEqual({
      shiftStartMinute: null,
      shiftEndMinute: null,
    });
    expect(shiftData({ shiftStart: '', shiftEnd: '' })).toEqual({
      shiftStartMinute: null,
      shiftEndMinute: null,
    });
  });
});

describe('EmployeesService gaps', () => {
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const BOSS = { agencyId: AGENCY, id: id(1), role: 'BOSS' as const };
  const MANAGER = { agencyId: AGENCY, id: id(2), role: 'MANAGER' as const };
  const TL = { agencyId: AGENCY, id: id(3), role: 'TL' as const };
  const ACCOUNTS = { agencyId: AGENCY, id: id(4), role: 'ACCOUNTS' as const };

  type Mock = ReturnType<typeof vi.fn>;
  const person = (over: Record<string, unknown> = {}) => ({
    id: id(5),
    name: 'Deepa',
    email: 'deepa@example.test',
    role: 'RECRUITER',
    joiningDate: null,
    shiftStartMinute: null,
    shiftEndMinute: null,
    archivedAt: null,
    ...over,
  });

  function harness(
    options: {
      limits?: Partial<Record<'assertWithin' | 'branchInUse', Mock>>;
      settingsGet?: Mock;
      presence?: Mock;
    } = {},
  ) {
    const m = {
      userFindFirst: vi.fn().mockResolvedValue(null),
      userFindMany: vi.fn().mockResolvedValue([]),
      userFindUnique: vi.fn().mockResolvedValue(null),
      userCount: vi.fn().mockResolvedValue(0),
      userUpdate: vi.fn().mockResolvedValue(person()),
      userCreate: vi.fn().mockResolvedValue(person()),
      clientCount: vi.fn().mockResolvedValue(0),
      vendorCount: vi.fn().mockResolvedValue(0),
      vendorLogin: vi.fn().mockResolvedValue(null),
      userChangeFindMany: vi.fn().mockResolvedValue([]),
      userChangeCount: vi.fn().mockResolvedValue(0),
      userChangeCreate: vi.fn(),
      userChangeCreateMany: vi.fn(),
      salaryChangeCreate: vi.fn(),
      noticeChangeCreate: vi.fn(),
      overrideFindMany: vi.fn().mockResolvedValue([]),
      overrideDeleteMany: vi.fn(),
      permissionChangeCreateMany: vi.fn(),
      recordScopeChangeCreate: vi.fn(),
      sensitiveReadCreate: vi.fn().mockResolvedValue({}),
      queryRaw: vi.fn().mockResolvedValue([]),
      assertWithin:
        options.limits?.assertWithin ?? vi.fn().mockResolvedValue(undefined),
      branchInUse:
        options.limits?.branchInUse ?? vi.fn().mockResolvedValue(true),
      settingsGet: options.settingsGet ?? vi.fn(),
      presence: options.presence ?? vi.fn().mockResolvedValue(new Map()),
    };
    const db = {
      user: {
        findFirst: m.userFindFirst,
        findMany: m.userFindMany,
        findUnique: m.userFindUnique,
        count: m.userCount,
        update: m.userUpdate,
        create: m.userCreate,
      },
      client: { count: m.clientCount },
      vendor: { count: m.vendorCount },
      vendorUser: { findUnique: m.vendorLogin },
      userChange: {
        findMany: m.userChangeFindMany,
        count: m.userChangeCount,
        create: m.userChangeCreate,
        createMany: m.userChangeCreateMany,
      },
      permissionOverride: {
        findMany: m.overrideFindMany,
        deleteMany: m.overrideDeleteMany,
      },
      permissionChange: { createMany: m.permissionChangeCreateMany },
      recordScopeChange: { create: m.recordScopeChangeCreate },
      salaryChange: { create: m.salaryChangeCreate },
      noticePeriodChange: { create: m.noticeChangeCreate },
      sensitiveRead: { create: m.sensitiveReadCreate },
      $queryRaw: m.queryRaw,
    };
    const prisma = {
      ...db,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: typeof db) => unknown)(db)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    const service = new EmployeesService(
      prisma as unknown as PrismaService,
      { get: m.settingsGet } as unknown as AppSettingsService,
      { statuses: m.presence } as unknown as PresenceService,
      {
        assertWithin: m.assertWithin,
        branchInUse: m.branchInUse,
      } as unknown as LimitsService,
    );
    return { service, prisma, db, ...m };
  }

  const target = (over: Record<string, unknown> = {}) => ({
    id: id(5),
    role: 'TL',
    reportsToId: id(2),
    _count: { reports: 0, managedClients: 0, ownedVendors: 0 },
    ...over,
  });
  const lineManager = (over: Record<string, unknown> = {}) => ({
    id: id(2),
    role: 'MANAGER',
    archivedAt: null,
    reportsToId: id(1),
    ...over,
  });

  describe('create', () => {
    const dto = {
      name: 'Deepa',
      email: 'deepa@example.test',
      password: 'long-enough',
      role: 'TL' as const,
      reportsToId: id(2),
      employeeType: 'FULL_TIME' as const,
      paymentFrequency: 'MONTHLY' as const,
    };

    it('lets a Manager add a Team Lead under themselves, in their own agency, counting the seat first', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(null) // email free
        .mockResolvedValueOnce(lineManager()) // the manager, inside the chain rule
        .mockResolvedValueOnce({ reportsToId: null }); // chain above
      await h.service.create(MANAGER, { ...dto, joiningDate: '2026-12-01' });
      expect(h.assertWithin).toHaveBeenCalledWith(h.db, AGENCY, 'SEATS');
      const data = h.userCreate.mock.calls[0]?.[0].data as Record<
        string,
        unknown
      >;
      expect(data).toMatchObject({
        agencyId: AGENCY,
        reportsToId: id(2),
        role: 'TL',
        joiningDate: new Date('2026-12-01T00:00:00.000Z'),
      });
      expect(data.agencyId).toBe(MANAGER.agencyId);
    });

    it('looks up an email inside the caller agency only', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce({ id: id(9) });
      await expect(h.service.create(BOSS, dto)).rejects.toThrow(
        new ConflictException('Someone with this email already exists.'),
      );
      expect(h.userFindFirst.mock.calls[0]?.[0].where).toEqual({
        email: 'deepa@example.test',
        agencyId: AGENCY,
      });
    });

    it('refuses an email that too many agencies already hold, and writes nothing', async () => {
      const h = harness();
      h.userCount.mockResolvedValueOnce(5);
      await expect(h.service.create(BOSS, dto)).rejects.toThrow(
        new ConflictException(
          'This email is already used in too many agencies. Use a different email.',
        ),
      );
      expect(h.userCreate).not.toHaveBeenCalled();
    });

    it('a full seat plan stops the create and nothing is written', async () => {
      const full = new ConflictException('Your plan has no free seat.');
      const h = harness({
        limits: { assertWithin: vi.fn().mockRejectedValue(full) },
      });
      h.userFindFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(lineManager({ id: id(2) }))
        .mockResolvedValueOnce({ reportsToId: null });
      await expect(h.service.create(BOSS, dto)).rejects.toBe(full);
      expect(h.userCreate).not.toHaveBeenCalled();
    });

    it('rethrows an error that is not a duplicate email unchanged', async () => {
      const h = harness();
      const boom = new Error('boom');
      h.userFindFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(lineManager())
        .mockResolvedValueOnce({ reportsToId: null });
      h.userCreate.mockRejectedValueOnce(boom);
      await expect(h.service.create(BOSS, dto)).rejects.toBe(boom);
    });

    it('refuses a half shift before it hashes the password or opens a transaction', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(lineManager())
        .mockResolvedValueOnce({ reportsToId: null });
      await expect(
        h.service.create(BOSS, { ...dto, shiftStart: '09:00' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(h.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('an Owner may not report to anyone, and the line message names the role', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(lineManager({ role: 'BOSS' }))
        .mockResolvedValueOnce({ reportsToId: null });
      await expect(
        h.service.create(BOSS, { ...dto, role: 'BOSS' }),
      ).rejects.toThrow('The Owner reports to no one.');
    });

    it('the Owner gets "not found" for an unknown manager, scoped to the agency', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      await expect(h.service.create(BOSS, dto)).rejects.toThrow(
        new BadRequestException('That reporting manager was not found.'),
      );
      expect(h.userFindFirst.mock.calls[1]?.[0].where).toEqual({
        AND: [{ id: id(2) }, { agencyId: AGENCY }],
      });
    });

    it('rejects an archived manager', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(lineManager({ archivedAt: new Date() }))
        .mockResolvedValueOnce({ reportsToId: null });
      await expect(h.service.create(BOSS, dto)).rejects.toThrow(
        'That reporting manager has been archived. Choose someone active.',
      );
    });
  });

  describe('update (role change side effects)', () => {
    it('Manager editing a role outside TL and Recruiter is a 403 before any write', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(target());
      await expect(
        h.service.update(MANAGER, id(5), { role: 'BOSS' }),
      ).rejects.toThrow(
        new ForbiddenException(
          'Managers can only add or edit team leads and recruiters.',
        ),
      );
      expect(h.userUpdate).not.toHaveBeenCalled();
    });

    it('a Manager cannot move someone into the Manager role either', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(target());
      await expect(
        h.service.update(MANAGER, id(5), { role: 'MANAGER' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('moving to a role with no record scope clears the scope and a stray branch, and logs it', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(target({ role: 'TL', reportsToId: id(2) }))
        .mockResolvedValueOnce(lineManager())
        .mockResolvedValueOnce({ reportsToId: null });
      h.queryRaw.mockResolvedValueOnce([{ role: 'TL', reportsToId: id(2) }]);
      h.userFindUnique.mockResolvedValueOnce({
        recordScope: 'TEAM',
        branch: 'Pune',
      });
      h.overrideFindMany.mockResolvedValueOnce([
        { id: 'o1', module: 'CLIENTS', action: 'VIEW', effect: 'DENY' },
        { id: 'o2', module: 'PAYROLL', action: 'EDIT', effect: 'ALLOW' },
      ]);
      await h.service.update(BOSS, id(5), { role: 'ACCOUNTS' });
      expect(h.userUpdate.mock.calls[0]?.[0].data).toMatchObject({
        recordScope: null,
        branch: null,
      });
      expect(h.recordScopeChangeCreate).toHaveBeenCalledWith({
        data: {
          userId: id(5),
          fromScope: 'TEAM',
          toScope: null,
          fromBranch: 'Pune',
          toBranch: null,
          changedById: BOSS.id,
        },
      });
      expect(h.userChangeCreateMany).toHaveBeenCalledWith({
        data: [
          {
            userId: id(5),
            kind: 'ROLE',
            fromRole: 'TL',
            toRole: 'ACCOUNTS',
            changedById: BOSS.id,
          },
        ],
      });
      expect(h.overrideDeleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['o1', 'o2'] } },
      });
      expect(h.permissionChangeCreateMany).toHaveBeenCalledWith({
        data: [
          {
            userId: id(5),
            module: 'CLIENTS',
            action: 'VIEW',
            fromEffect: 'DENY',
            toEffect: null,
            changedById: BOSS.id,
          },
          {
            userId: id(5),
            module: 'PAYROLL',
            action: 'EDIT',
            fromEffect: 'ALLOW',
            toEffect: null,
            changedById: BOSS.id,
          },
        ],
      });
    });

    it('with no scope or branch stored and no overrides, a role change logs neither', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(target())
        .mockResolvedValueOnce(lineManager())
        .mockResolvedValueOnce({ reportsToId: null });
      h.queryRaw.mockResolvedValueOnce([{ role: 'TL', reportsToId: id(2) }]);
      h.userFindUnique.mockResolvedValueOnce({
        recordScope: null,
        branch: null,
      });
      await h.service.update(BOSS, id(5), { role: 'ACCOUNTS' });
      expect(h.recordScopeChangeCreate).not.toHaveBeenCalled();
      expect(h.permissionChangeCreateMany).not.toHaveBeenCalled();
      expect(h.overrideDeleteMany).not.toHaveBeenCalled();
    });

    it('refuses a role change that loses ownership while the person owns clients or vendors', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(
        target({
          role: 'MANAGER',
          reportsToId: id(1),
          _count: { reports: 0, managedClients: 1, ownedVendors: 0 },
        }),
      );
      await expect(
        h.service.update(BOSS, id(5), { role: 'TL', reportsToId: id(2) }),
      ).rejects.toThrow(
        new BadRequestException(
          "Give this person's clients and vendors to someone else first, then try again.",
        ),
      );
      expect(h.userUpdate).not.toHaveBeenCalled();
    });

    it('a Manager made Owner keeps their clients (no ownership lost) and skips the admin check', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(
        target({
          role: 'MANAGER',
          reportsToId: id(1),
          _count: { reports: 0, managedClients: 2, ownedVendors: 1 },
        }),
      );
      h.queryRaw.mockResolvedValueOnce([
        { role: 'MANAGER', reportsToId: id(1) },
      ]);
      h.userFindUnique.mockResolvedValueOnce({
        recordScope: null,
        branch: null,
      });
      await h.service.update(BOSS, id(5), { role: 'BOSS', reportsToId: null });
      expect(h.userUpdate).toHaveBeenCalledTimes(1);
      expect(h.userCount).not.toHaveBeenCalled();
      expect(h.clientCount).not.toHaveBeenCalled();
    });

    it('demoting the last platform admin is a 409 that writes nothing', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(target({ role: 'MANAGER', reportsToId: id(1) }))
        .mockResolvedValueOnce(lineManager({ id: id(8) }))
        .mockResolvedValueOnce({ reportsToId: null });
      h.userCount.mockResolvedValueOnce(1);
      h.queryRaw.mockResolvedValueOnce([{ id: id(5) }]);
      await expect(
        h.service.update(BOSS, id(5), { role: 'TL', reportsToId: id(8) }),
      ).rejects.toThrow(
        new ConflictException(
          'This person is the last platform admin. Make another Owner a platform admin first.',
        ),
      );
      expect(h.userUpdate).not.toHaveBeenCalled();
      expect(h.userChangeCreateMany).not.toHaveBeenCalled();
      // The admin rows are locked, but the person's own row was never reached.
      expect(h.queryRaw).toHaveBeenCalledTimes(1);
    });

    it('a platform admin may be demoted when another admin is left', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(target({ role: 'MANAGER', reportsToId: id(1) }))
        .mockResolvedValueOnce(lineManager({ id: id(8) }))
        .mockResolvedValueOnce({ reportsToId: null });
      h.userCount.mockResolvedValueOnce(1);
      h.queryRaw
        .mockResolvedValueOnce([{ id: id(5) }, { id: id(6) }])
        .mockResolvedValueOnce([{ role: 'MANAGER', reportsToId: id(1) }]);
      h.userFindUnique.mockResolvedValueOnce({
        recordScope: null,
        branch: null,
      });
      await h.service.update(BOSS, id(5), { role: 'TL', reportsToId: id(8) });
      expect(h.userUpdate).toHaveBeenCalledTimes(1);
    });

    it('a person who vanished between the read and the lock is a 404', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(target())
        .mockResolvedValueOnce(lineManager({ id: id(8) }))
        .mockResolvedValueOnce({ reportsToId: null });
      h.queryRaw.mockResolvedValueOnce([]);
      await expect(
        h.service.update(BOSS, id(5), { reportsToId: id(8) }),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
      expect(h.userUpdate).not.toHaveBeenCalled();
    });

    it('a profile edit of oneself is allowed, and a name-only edit takes no row lock', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(
        target({ id: BOSS.id, role: 'BOSS', reportsToId: null }),
      );
      await h.service.update(BOSS, BOSS.id, { name: 'Deepa' });
      expect(h.userUpdate).toHaveBeenCalledTimes(1);
      expect(h.queryRaw).not.toHaveBeenCalled();
      expect(h.userChangeCreateMany).not.toHaveBeenCalled();
    });

    it('a self edit of the reporting line is refused with the own-line sentence', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(
        target({ id: BOSS.id, role: 'BOSS', reportsToId: null }),
      );
      await expect(
        h.service.update(BOSS, BOSS.id, { reportsToId: id(7) }),
      ).rejects.toThrow("You can't change your own role or reporting line.");
    });

    it('an unchanged email of the same person is not a conflict, and the check ignores their own row', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(target())
        .mockResolvedValueOnce(null);
      await h.service.update(BOSS, id(5), { email: 'same@example.test' });
      expect(h.userFindFirst.mock.calls[1]?.[0].where).toEqual({
        email: 'same@example.test',
        agencyId: AGENCY,
        id: { not: id(5) },
      });
      expect(h.userCount.mock.calls[0]?.[0].where).toEqual({
        email: 'same@example.test',
        id: { not: id(5) },
      });
    });

    it('an email held too widely is a 409 on edit too', async () => {
      const h = harness();
      h.userFindFirst
        .mockResolvedValueOnce(target())
        .mockResolvedValueOnce(null);
      h.userCount.mockResolvedValueOnce(5);
      await expect(
        h.service.update(BOSS, id(5), { email: 'x@example.test' }),
      ).rejects.toThrow(ConflictException);
      expect(h.userUpdate).not.toHaveBeenCalled();
    });

    it('the lookup of the target excludes archived people and uses the edit scope', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(null);
      await expect(
        h.service.update(MANAGER, id(5), { name: 'Deepa' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(h.userFindFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [
          { id: id(5) },
          { archivedAt: null },
          {
            role: { in: ['TL', 'RECRUITER'] },
            OR: [
              { reportsToId: MANAGER.id },
              { reportsTo: { reportsToId: MANAGER.id } },
            ],
          },
        ],
      });
    });
  });

  describe('archive refusals', () => {
    it('refuses, in order: yourself, active reports, owned clients or vendors', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(
        target({ id: BOSS.id, role: 'BOSS', reportsToId: null }),
      );
      await expect(h.service.archive(BOSS, BOSS.id)).rejects.toThrow(
        "You can't archive yourself.",
      );
      h.userFindFirst.mockResolvedValueOnce(
        target({
          _count: { reports: 2, managedClients: 1, ownedVendors: 1 },
        }),
      );
      await expect(h.service.archive(BOSS, id(5))).rejects.toThrow(
        "Move this person's reports to someone else first, then try again.",
      );
      h.userFindFirst.mockResolvedValueOnce(
        target({ _count: { reports: 0, managedClients: 0, ownedVendors: 1 } }),
      );
      await expect(h.service.archive(BOSS, id(5))).rejects.toThrow(
        "Give this person's clients and vendors to someone else first, then try again.",
      );
      expect(h.userUpdate).not.toHaveBeenCalled();
    });

    it('stamps archivedAt and writes one ARCHIVE row on success', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(target());
      h.queryRaw.mockResolvedValueOnce([{ role: 'TL', reportsToId: id(2) }]);
      await h.service.archive(BOSS, id(5));
      expect(h.userUpdate.mock.calls[0]?.[0].data.archivedAt).toBeInstanceOf(
        Date,
      );
      expect(h.userChangeCreate).toHaveBeenCalledWith({
        data: { userId: id(5), kind: 'ARCHIVE', changedById: BOSS.id },
      });
    });
  });

  describe('setRecordAccess', () => {
    const lock = (
      h: ReturnType<typeof harness>,
      row: Record<string, unknown>,
    ) => h.queryRaw.mockResolvedValueOnce([row]);

    it('refuses BRANCH without a branch before any transaction', async () => {
      const h = harness();
      await expect(
        h.service.setRecordAccess(BOSS, id(5), {
          recordScope: 'BRANCH',
          branch: null,
        }),
      ).rejects.toThrow('Enter the branch to give branch-wide access.');
      expect(h.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a scope or a branch for a role that has none', async () => {
      const h = harness();
      lock(h, { role: 'MANAGER', recordScope: null, branch: null });
      await expect(
        h.service.setRecordAccess(BOSS, id(5), {
          recordScope: 'TEAM',
          branch: null,
        }),
      ).rejects.toThrow(
        'Only a Team Lead or a Recruiter has a record scope or a branch.',
      );
      lock(h, { role: 'ACCOUNTS', recordScope: null, branch: null });
      await expect(
        h.service.setRecordAccess(BOSS, id(5), {
          recordScope: null,
          branch: 'Pune',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(h.userUpdate).not.toHaveBeenCalled();
    });

    it('is a 404 for an archived or unknown person, and the lock looks inside the id only', async () => {
      const h = harness();
      await expect(
        h.service.setRecordAccess(BOSS, id(5), {
          recordScope: null,
          branch: null,
        }),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
    });

    it('clears both on a TL and logs only when something differed', async () => {
      const h = harness();
      lock(h, { role: 'TL', recordScope: null, branch: null });
      await h.service.setRecordAccess(BOSS, id(5), {
        recordScope: null,
        branch: null,
      });
      expect(h.recordScopeChangeCreate).not.toHaveBeenCalled();
      lock(h, { role: 'TL', recordScope: 'TEAM', branch: null });
      await h.service.setRecordAccess(BOSS, id(5), {
        recordScope: null,
        branch: null,
      });
      expect(h.recordScopeChangeCreate).toHaveBeenCalledWith({
        data: {
          userId: id(5),
          fromScope: 'TEAM',
          toScope: null,
          fromBranch: null,
          toBranch: null,
          changedById: BOSS.id,
        },
      });
    });

    it('takes the stored spelling of a branch (matching ignoring case) in the caller agency', async () => {
      const h = harness();
      lock(h, { role: 'RECRUITER', recordScope: null, branch: null });
      h.queryRaw.mockResolvedValueOnce([{ branch: 'Pune' }]);
      await h.service.setRecordAccess(BOSS, id(5), {
        recordScope: 'BRANCH',
        branch: 'pune',
      });
      const sql = h.queryRaw.mock.calls[1] as unknown as [
        readonly string[],
        ...unknown[],
      ];
      expect(sql.slice(1)).toEqual([AGENCY, 'pune']);
      expect(sql[0].join('?')).toContain('"agencyId" = ?');
      expect(h.userUpdate.mock.calls[0]?.[0].data).toEqual({
        recordScope: 'BRANCH',
        branch: 'Pune',
      });
      expect(h.recordScopeChangeCreate.mock.calls[0]?.[0].data).toMatchObject({
        toScope: 'BRANCH',
        toBranch: 'Pune',
      });
    });

    it('keeps the typed branch when nobody has a spelling for it yet, and checks the plan for a new branch', async () => {
      const h = harness({
        limits: { branchInUse: vi.fn().mockResolvedValue(false) },
      });
      lock(h, { role: 'RECRUITER', recordScope: null, branch: null });
      h.queryRaw.mockResolvedValueOnce([]);
      await h.service.setRecordAccess(BOSS, id(5), {
        recordScope: 'BRANCH',
        branch: 'Goa',
      });
      expect(h.userUpdate.mock.calls[0]?.[0].data.branch).toBe('Goa');
      expect(h.assertWithin).toHaveBeenCalledWith(h.db, AGENCY, 'BRANCHES');
    });

    it('does not count a branch that is already in use against the plan', async () => {
      const h = harness();
      lock(h, { role: 'RECRUITER', recordScope: null, branch: null });
      h.queryRaw.mockResolvedValueOnce([{ branch: 'Pune' }]);
      await h.service.setRecordAccess(BOSS, id(5), {
        recordScope: 'BRANCH',
        branch: 'Pune',
      });
      expect(h.branchInUse).toHaveBeenCalledWith(h.db, AGENCY, 'Pune');
      expect(h.assertWithin).not.toHaveBeenCalled();
    });

    it('a plan with no room for a new branch stops the write', async () => {
      const full = new ConflictException('Branch limit reached.');
      const h = harness({
        limits: {
          branchInUse: vi.fn().mockResolvedValue(false),
          assertWithin: vi.fn().mockRejectedValue(full),
        },
      });
      lock(h, { role: 'TL', recordScope: null, branch: null });
      h.queryRaw.mockResolvedValueOnce([]);
      await expect(
        h.service.setRecordAccess(BOSS, id(5), {
          recordScope: 'BRANCH',
          branch: 'Goa',
        }),
      ).rejects.toBe(full);
      expect(h.userUpdate).not.toHaveBeenCalled();
    });

    it('unchanged scope and branch write no log row', async () => {
      const h = harness();
      lock(h, { role: 'TL', recordScope: 'BRANCH', branch: 'Pune' });
      h.queryRaw.mockResolvedValueOnce([{ branch: 'Pune' }]);
      await h.service.setRecordAccess(BOSS, id(5), {
        recordScope: 'BRANCH',
        branch: 'pune',
      });
      expect(h.recordScopeChangeCreate).not.toHaveBeenCalled();
    });
  });

  describe('setSalary gaps', () => {
    const lockSalary = (
      h: ReturnType<typeof harness>,
      row: Record<string, unknown>,
    ) => h.queryRaw.mockResolvedValueOnce([row]);

    it('reads the agency rule with the caller agency', async () => {
      const h = harness({ settingsGet: vi.fn().mockResolvedValue('all') });
      await expect(h.service.salaryRule(BOSS)).resolves.toEqual({
        accountsMayTarget: 'all',
      });
      expect(h.settingsGet).toHaveBeenCalledWith(
        'salary.accountsMayTarget',
        AGENCY,
      );
    });

    it('a basic wage above the new salary is a 400, and the kept basic counts when it is left out', async () => {
      const h = harness({ settingsGet: vi.fn().mockResolvedValue('all') });
      lockSalary(h, {
        salaryPaise: 2_000_000,
        basicSalaryPaise: 1_500_000,
        noticePeriodDays: null,
        role: 'RECRUITER',
      });
      await expect(
        h.service.setSalary(BOSS, id(5), { salaryPaise: 1_200_000 }),
      ).rejects.toThrow("The basic wage can't be more than the salary.");
      expect(h.userUpdate).not.toHaveBeenCalled();
    });

    it('a basic wage equal to the salary is allowed', async () => {
      const h = harness({ settingsGet: vi.fn().mockResolvedValue('all') });
      lockSalary(h, {
        salaryPaise: 2_000_000,
        basicSalaryPaise: null,
        noticePeriodDays: null,
        role: 'RECRUITER',
      });
      await h.service.setSalary(BOSS, id(5), {
        salaryPaise: 1_200_000,
        basicSalaryPaise: 1_200_000,
      });
      expect(h.userUpdate.mock.calls[0]?.[0].data).toMatchObject({
        salaryPaise: 1_200_000,
        basicSalaryPaise: 1_200_000,
      });
    });

    it('clearing the salary clears the basic wage too, with no comparison', async () => {
      const h = harness({ settingsGet: vi.fn().mockResolvedValue('all') });
      lockSalary(h, {
        salaryPaise: 2_000_000,
        basicSalaryPaise: 1_000_000,
        noticePeriodDays: null,
        role: 'RECRUITER',
      });
      await h.service.setSalary(BOSS, id(5), {
        salaryPaise: null,
        basicSalaryPaise: 9_999_999,
      });
      expect(h.userUpdate.mock.calls[0]?.[0].data).toMatchObject({
        salaryPaise: null,
        basicSalaryPaise: null,
      });
      expect(h.salaryChangeCreate).toHaveBeenCalledWith({
        data: {
          userId: id(5),
          fromPaise: 2_000_000,
          toPaise: null,
          fromBasicPaise: 1_000_000,
          toBasicPaise: null,
          changedById: BOSS.id,
        },
      });
    });

    it('Accounts is refused a person outside the Owner rule with the Ask-the-Owner sentence', async () => {
      const h = harness({ settingsGet: vi.fn().mockResolvedValue('none') });
      lockSalary(h, {
        salaryPaise: null,
        basicSalaryPaise: null,
        noticePeriodDays: null,
        role: 'TL',
      });
      await expect(
        h.service.setSalary(ACCOUNTS, id(5), { salaryPaise: 1_000_000 }),
      ).rejects.toThrow(
        new ForbiddenException(
          "You can't set this person's salary. Ask the Owner.",
        ),
      );
      expect(h.userUpdate).not.toHaveBeenCalled();
    });

    it('a notice-period-only edit leaves the salary columns as they are and writes no salary row', async () => {
      const h = harness({ settingsGet: vi.fn().mockResolvedValue('all') });
      lockSalary(h, {
        salaryPaise: 2_000_000,
        basicSalaryPaise: 1_000_000,
        noticePeriodDays: 30,
        role: 'RECRUITER',
      });
      await h.service.setSalary(BOSS, id(5), {
        salaryPaise: 2_000_000,
        noticePeriodDays: 60,
      });
      expect(h.userUpdate.mock.calls[0]?.[0].data).toEqual({
        salaryPaise: 2_000_000,
        basicSalaryPaise: 1_000_000,
        noticePeriodDays: 60,
      });
      expect(h.salaryChangeCreate).not.toHaveBeenCalled();
      expect(h.noticeChangeCreate).toHaveBeenCalledWith({
        data: {
          userId: id(5),
          fromDays: 30,
          toDays: 60,
          changedById: BOSS.id,
        },
      });
    });
  });

  describe('list', () => {
    const query = { page: 1, pageSize: 10 };

    it('writes one sensitive read for a salary role whose page holds other people', async () => {
      const h = harness();
      h.userFindMany.mockResolvedValueOnce([
        person({ id: BOSS.id }),
        person({ id: id(5) }),
        person({ id: id(6) }),
      ]);
      await h.service.list(BOSS, { ...query, q: 'deepa' });
      expect(h.sensitiveReadCreate).toHaveBeenCalledTimes(1);
      expect(h.sensitiveReadCreate.mock.calls[0]?.[0].data).toMatchObject({
        kind: 'EMPLOYEE_LIST',
        actorId: BOSS.id,
        rowCount: 3,
      });
    });

    it('writes none for a page of only oneself, an empty page, or a role without salary', async () => {
      const h = harness();
      h.userFindMany.mockResolvedValueOnce([person({ id: BOSS.id })]);
      await h.service.list(BOSS, query);
      h.userFindMany.mockResolvedValueOnce([]);
      await h.service.list(BOSS, query);
      h.userFindMany.mockResolvedValueOnce([person({ id: id(5) })]);
      await h.service.list(TL, query);
      expect(h.sensitiveReadCreate).not.toHaveBeenCalled();
    });

    it('an empty page makes no attendance query and past the end keeps the total', async () => {
      const h = harness();
      h.userCount.mockResolvedValueOnce(7);
      const out = await h.service.list(BOSS, { page: 9, pageSize: 10 });
      expect(out).toEqual({ items: [], total: 7, page: 9, pageSize: 10 });
      expect(h.userFindMany).toHaveBeenCalledTimes(1);
      expect(h.userFindMany.mock.calls[0]?.[0].skip).toBe(80);
    });

    it('searches four columns, ignoring case, with the same where for the rows and the count', async () => {
      const h = harness();
      await h.service.list(BOSS, { ...query, q: 'deepa', role: 'RECRUITER' });
      const contains = { contains: 'deepa', mode: 'insensitive' };
      const where = h.userFindMany.mock.calls[0]?.[0].where;
      expect(where).toEqual({
        AND: [
          { archivedAt: null },
          { agencyId: AGENCY },
          { role: 'RECRUITER' },
          {
            OR: [
              { name: contains },
              { email: contains },
              { designation: contains },
              { department: contains },
            ],
          },
        ],
      });
      expect(h.userCount).toHaveBeenCalledWith({ where });
    });

    it('keys attendance only for people inside the attendance scope, and presence for all', async () => {
      const h = harness({
        presence: vi
          .fn()
          .mockResolvedValue(new Map([[id(5), { status: 'ONLINE' }]])),
      });
      h.userFindMany
        .mockResolvedValueOnce([person({ id: id(5) }), person({ id: id(6) })])
        // The second query is the attendance lookup; only id(5) is in scope.
        .mockResolvedValueOnce([
          { id: id(5), attendanceDays: [], leaveRequests: [] },
        ]);
      const out = await h.service.list(TL, query);
      const attendance = h.userFindMany.mock.calls[1]?.[0];
      expect(attendance.where.AND).toEqual([
        { id: { in: [id(5), id(6)] } },
        { OR: [{ id: TL.id }, { reportsToId: TL.id }] },
      ]);
      expect(
        out.items.map((i) => [i.id, i.attendanceStatus, i.presence]),
      ).toEqual([
        [id(5), 'NOT_CHECKED_IN', 'ONLINE'],
        [id(6), null, null],
      ]);
    });
  });

  describe('findOne', () => {
    it('reads an archived person only where the role allows, with the where of that role', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValue(person());
      await h.service.findOne(BOSS, id(5));
      expect(h.userFindFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [{ id: id(5) }, { agencyId: AGENCY }],
      });
      await h.service.findOne(MANAGER, id(5));
      expect(h.userFindFirst.mock.calls[1]?.[0].where).toEqual({
        AND: [
          { id: id(5) },
          {
            AND: [
              { agencyId: AGENCY },
              {
                OR: [
                  { archivedAt: null },
                  {
                    role: { in: ['TL', 'RECRUITER'] },
                    OR: [
                      { reportsToId: MANAGER.id },
                      { reportsTo: { reportsToId: MANAGER.id } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
      await h.service.findOne(TL, id(5));
      expect(h.userFindFirst.mock.calls[2]?.[0].where).toEqual({
        AND: [{ id: id(5) }, { archivedAt: null, agencyId: AGENCY }],
      });
    });

    it('is a 404 when the reader may not see the row', async () => {
      const h = harness();
      await expect(h.service.findOne(TL, id(5))).rejects.toThrow(
        new NotFoundException('This person was not found.'),
      );
    });

    it("logs a read of someone else's salary, never one's own or a role without salary", async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValue(
        person({ salaryPaise: 300_000, basicSalaryPaise: null }),
      );
      await h.service.findOne(BOSS, id(5));
      expect(h.sensitiveReadCreate).toHaveBeenCalledTimes(1);
      expect(h.sensitiveReadCreate.mock.calls[0]?.[0].data).toMatchObject({
        kind: 'EMPLOYEE_SALARY',
        actorId: BOSS.id,
        employeeId: id(5),
      });
      await h.service.findOne(BOSS, BOSS.id);
      expect(h.sensitiveReadCreate).toHaveBeenCalledTimes(1);
      h.userFindFirst.mockResolvedValue(person());
      await h.service.findOne(TL, id(5));
      expect(h.sensitiveReadCreate).toHaveBeenCalledTimes(1);
    });

    it('a null salary and basic wage is not a sensitive read', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValue(
        person({ salaryPaise: null, basicSalaryPaise: null }),
      );
      await h.service.findOne(BOSS, id(5));
      expect(h.sensitiveReadCreate).not.toHaveBeenCalled();
    });
  });

  describe('changes', () => {
    it('lists newest first inside the edit scope, converts times and keeps the total', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce({ id: id(5) });
      h.userChangeFindMany.mockResolvedValueOnce([
        {
          id: id(90),
          kind: 'ROLE',
          fromRole: 'TL',
          toRole: 'MANAGER',
          fromReportsTo: null,
          toReportsTo: null,
          changedBy: { id: BOSS.id, name: 'Deepa', role: 'BOSS' },
          createdAt: new Date('2026-12-01T05:00:00.000Z'),
        },
      ]);
      h.userChangeCount.mockResolvedValueOnce(14);
      const out = await h.service.changes(BOSS, id(5), {
        page: 2,
        pageSize: 10,
      });
      const args = h.userChangeFindMany.mock.calls[0]?.[0];
      expect(args.where).toEqual({ userId: id(5) });
      expect(args.orderBy).toEqual([
        { createdAt: 'desc' },
        { kind: 'asc' },
        { id: 'desc' },
      ]);
      expect(args.skip).toBe(10);
      expect(h.userChangeCount).toHaveBeenCalledWith({
        where: { userId: id(5) },
      });
      expect(out).toMatchObject({ total: 14, page: 2, pageSize: 10 });
      expect(out.items[0]?.createdAt).toBe('2026-12-01T05:00:00.000Z');
    });

    it('never reads the log of someone outside the scope', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(null);
      await expect(
        h.service.changes(MANAGER, id(5), { page: 1, pageSize: 10 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(h.userChangeFindMany).not.toHaveBeenCalled();
    });
  });

  describe('orgTree', () => {
    it('reads one more than the limit, and draws the tree at exactly the limit', async () => {
      const h = harness();
      const rows = Array.from({ length: ORG_TREE_MAX }, (_, i) => ({
        id: id(i + 1),
        name: `Deepa ${i}`,
        role: 'RECRUITER' as Role,
        designation: null,
        reportsToId: null,
      }));
      h.userFindMany.mockResolvedValueOnce(rows);
      const tree = await h.service.orgTree(BOSS);
      expect(tree).toHaveLength(ORG_TREE_MAX);
      expect(h.userFindMany.mock.calls[0]?.[0]).toMatchObject({
        where: { archivedAt: null, agencyId: AGENCY },
        take: ORG_TREE_MAX + 1,
      });
    });
  });

  describe('chainAbove', () => {
    type Chain = { chainAbove: (start: string | null) => Promise<string[]> };

    it('stops at the depth limit', async () => {
      const h = harness();
      let n = 100;
      h.userFindFirst.mockImplementation(() =>
        Promise.resolve({ reportsToId: id(++n) }),
      );
      const chain = await (h.service as unknown as Chain).chainAbove(id(99));
      expect(chain).toHaveLength(10);
    });

    it('stops at a loop in old data without repeating an id', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValue({ reportsToId: id(99) });
      expect(await (h.service as unknown as Chain).chainAbove(id(99))).toEqual([
        id(99),
      ]);
    });

    it('is empty without a start', async () => {
      const h = harness();
      expect(await (h.service as unknown as Chain).chainAbove(null)).toEqual(
        [],
      );
      expect(h.userFindFirst).not.toHaveBeenCalled();
    });
  });

  describe('more rules', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('reads the day an overnight shift started for a person at 02:00 India time', async () => {
      // 20:30 UTC on 5 Dec is 02:00 on 6 Dec in India; a 22:00-06:00 shift still belongs to 5 Dec.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-05T20:30:00Z'));
      const h = harness();
      h.userFindMany
        .mockResolvedValueOnce([
          person({
            id: id(5),
            shiftStartMinute: 22 * 60,
            shiftEndMinute: 6 * 60,
          }),
        ])
        .mockResolvedValueOnce([
          {
            id: id(5),
            attendanceDays: [
              { day: new Date('2026-12-05'), checkOutAt: null },
              { day: new Date('2026-12-06'), checkOutAt: new Date() },
            ],
            leaveRequests: [],
          },
        ]);
      const out = await h.service.list(BOSS, { page: 1, pageSize: 10 });
      expect(out.items[0]?.attendanceStatus).toBe('CHECKED_IN');
      expect(
        h.userFindMany.mock.calls[1]?.[0].select.attendanceDays.where,
      ).toEqual({
        day: { in: [new Date('2026-12-05'), new Date('2026-12-06')] },
      });
    });

    it('reads the India date for a person with no shift', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-05T20:30:00Z'));
      const h = harness();
      h.userFindMany
        .mockResolvedValueOnce([person({ id: id(5) })])
        .mockResolvedValueOnce([
          {
            id: id(5),
            attendanceDays: [
              { day: new Date('2026-12-05'), checkOutAt: null },
              { day: new Date('2026-12-06'), checkOutAt: new Date() },
            ],
            leaveRequests: [],
          },
        ]);
      const out = await h.service.list(BOSS, { page: 1, pageSize: 10 });
      expect(out.items[0]?.attendanceStatus).toBe('CHECKED_OUT');
    });

    it('counts a full-day approved leave as on leave but not a half-day one', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-06T05:00:00Z'));
      const day = new Date('2026-12-06');
      const h = harness();
      h.userFindMany
        .mockResolvedValueOnce([person({ id: id(5) }), person({ id: id(6) })])
        .mockResolvedValueOnce([
          {
            id: id(5),
            attendanceDays: [],
            leaveRequests: [
              {
                startDate: day,
                endDate: day,
                startHalf: false,
                endHalf: false,
              },
            ],
          },
          {
            id: id(6),
            attendanceDays: [],
            leaveRequests: [
              { startDate: day, endDate: day, startHalf: true, endHalf: false },
            ],
          },
        ]);
      const out = await h.service.list(BOSS, { page: 1, pageSize: 10 });
      expect(out.items.map((i) => i.attendanceStatus)).toEqual([
        'ON_LEAVE',
        'NOT_CHECKED_IN',
      ]);
    });

    it('a check-in wins over approved leave', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-06T05:00:00Z'));
      const day = new Date('2026-12-06');
      const h = harness();
      h.userFindMany
        .mockResolvedValueOnce([person({ id: id(5) })])
        .mockResolvedValueOnce([
          {
            id: id(5),
            attendanceDays: [{ day, checkOutAt: null }],
            leaveRequests: [
              {
                startDate: day,
                endDate: day,
                startHalf: false,
                endHalf: false,
              },
            ],
          },
        ]);
      const out = await h.service.list(BOSS, { page: 1, pageSize: 10 });
      expect(out.items[0]?.attendanceStatus).toBe('CHECKED_IN');
    });

    it('a Manager cannot add a Manager: 403 before any lookup', async () => {
      const h = harness();
      await expect(
        h.service.create(MANAGER, {
          name: 'Deepa',
          email: 'deepa@example.test',
          password: 'long-enough',
          role: 'MANAGER',
          reportsToId: id(1),
          employeeType: 'FULL_TIME',
          paymentFrequency: 'MONTHLY',
          joiningDate: '2026-12-01',
        }),
      ).rejects.toThrow(
        new ForbiddenException(
          'Managers can only add or edit team leads and recruiters.',
        ),
      );
      expect(h.userFindFirst).not.toHaveBeenCalled();
      expect(h.assertWithin).not.toHaveBeenCalled();
    });

    it('moving a Team Lead to no manager is a 400 that names the role, with no write', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(target());
      await expect(
        h.service.update(BOSS, id(5), { reportsToId: null }),
      ).rejects.toThrow(
        new BadRequestException('A Team Lead must report to a Manager.'),
      );
      expect(h.userUpdate).not.toHaveBeenCalled();
      expect(h.userChangeCreateMany).not.toHaveBeenCalled();
    });

    it('sending the role the person already has writes no change row, no lock and touches no scope or overrides', async () => {
      const h = harness();
      h.userFindFirst.mockResolvedValueOnce(
        target({ role: 'RECRUITER', reportsToId: id(3) }),
      );
      await h.service.update(BOSS, id(5), { role: 'RECRUITER', name: 'Deepa' });
      expect(h.userUpdate).toHaveBeenCalledTimes(1);
      const data = h.userUpdate.mock.calls[0]?.[0].data;
      expect(data).not.toHaveProperty('recordScope');
      expect(data).not.toHaveProperty('branch');
      expect(h.queryRaw).not.toHaveBeenCalled();
      expect(h.userChangeCreateMany).not.toHaveBeenCalled();
      expect(h.recordScopeChangeCreate).not.toHaveBeenCalled();
      expect(h.overrideFindMany).not.toHaveBeenCalled();
      expect(h.userFindUnique).not.toHaveBeenCalled();
    });

    it('a notice period of 0 over a stored null is a logged change, not an absent value', async () => {
      const h = harness({ settingsGet: vi.fn().mockResolvedValue('all') });
      h.queryRaw.mockResolvedValueOnce([
        {
          salaryPaise: 100_000,
          basicSalaryPaise: null,
          noticePeriodDays: null,
          role: 'RECRUITER',
        },
      ]);
      await h.service.setSalary(BOSS, id(5), {
        salaryPaise: 100_000,
        noticePeriodDays: 0,
      });
      expect(h.userUpdate.mock.calls[0]?.[0].data).toEqual({
        salaryPaise: 100_000,
        basicSalaryPaise: null,
        noticePeriodDays: 0,
      });
      expect(h.noticeChangeCreate).toHaveBeenCalledWith({
        data: {
          userId: id(5),
          fromDays: null,
          toDays: 0,
          changedById: BOSS.id,
        },
      });
      expect(h.salaryChangeCreate).not.toHaveBeenCalled();
    });

    it('lowering the salary below the stored basic without sending a basic is a 400 and writes nothing', async () => {
      const h = harness({ settingsGet: vi.fn().mockResolvedValue('all') });
      h.queryRaw.mockResolvedValueOnce([
        {
          salaryPaise: 300_000,
          basicSalaryPaise: 200_000,
          noticePeriodDays: null,
          role: 'RECRUITER',
        },
      ]);
      await expect(
        h.service.setSalary(BOSS, id(5), { salaryPaise: 150_000 }),
      ).rejects.toThrow("The basic wage can't be more than the salary.");
      expect(h.userUpdate).not.toHaveBeenCalled();
      expect(h.salaryChangeCreate).not.toHaveBeenCalled();
    });
  });
});

describe('EmployeesService row lock and platform admin guard (r2-22)', () => {
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const BOSS = { agencyId: AGENCY, id: id(1), role: 'BOSS' as const };
  type Mock = ReturnType<typeof vi.fn>;
  let findFirst: Mock;
  let count: Mock;
  let update: Mock;
  let queryRaw: Mock;
  let logOne: Mock;
  let logMany: Mock;
  let service: EmployeesService;

  const person = (role: Role, reportsToId: string | null) => ({
    id: id(5),
    role,
    reportsToId,
    _count: { reports: 0, managedClients: 0, ownedVendors: 0 },
  });

  beforeEach(() => {
    findFirst = vi.fn();
    count = vi.fn().mockResolvedValue(0);
    update = vi.fn().mockResolvedValue({
      id: id(5),
      joiningDate: null,
      archivedAt: null,
    });
    queryRaw = vi.fn().mockResolvedValue([]);
    logOne = vi.fn();
    logMany = vi.fn();
    const tx = {
      user: { update, count },
      client: { count: vi.fn().mockResolvedValue(0) },
      vendor: { count: vi.fn().mockResolvedValue(0) },
      userChange: { create: logOne, createMany: logMany },
      recordScopeChange: { create: vi.fn() },
      permissionOverride: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn(),
      },
      $queryRaw: queryRaw,
    };
    const prisma = {
      user: { findFirst, count },
      vendorUser: { findUnique: vi.fn().mockResolvedValue(null) },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    } as unknown as PrismaService;
    service = new EmployeesService(
      prisma,
      { get: vi.fn() } as unknown as AppSettingsService,
      noPresence,
      noLimits,
    );
  });

  it('an archive is 409 when the role changed since it was read, and writes nothing', async () => {
    findFirst.mockResolvedValueOnce(person('RECRUITER', id(3)));
    queryRaw.mockResolvedValueOnce([{ role: 'TL', reportsToId: id(3) }]);
    await expect(service.archive(BOSS, id(5))).rejects.toThrow(
      'This person was changed by someone else. Reload and try again.',
    );
    expect(update).not.toHaveBeenCalled();
    expect(logOne).not.toHaveBeenCalled();
  });

  it('a line move is 409 when the role changed under it, and writes nothing', async () => {
    findFirst
      .mockResolvedValueOnce(person('RECRUITER', id(3)))
      .mockResolvedValueOnce({
        id: id(4),
        role: 'TL',
        archivedAt: null,
        reportsToId: id(2),
      })
      .mockResolvedValueOnce({ reportsToId: id(1) })
      .mockResolvedValueOnce({ reportsToId: null });
    queryRaw.mockResolvedValueOnce([{ role: 'TL', reportsToId: id(3) }]);
    await expect(
      service.update(BOSS, id(5), { reportsToId: id(4) }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(logMany).not.toHaveBeenCalled();
  });

  it('an archive of someone who is not a platform admin takes no admin-set lock', async () => {
    findFirst.mockResolvedValueOnce(person('RECRUITER', id(3)));
    count.mockResolvedValueOnce(0);
    queryRaw.mockResolvedValueOnce([{ role: 'RECRUITER', reportsToId: id(3) }]);
    await service.archive(BOSS, id(5));
    expect(count.mock.calls[0]![0]).toEqual({
      where: { id: id(5), platformAdmin: true, archivedAt: null },
    });
    // the only raw query is the person's own row lock
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const sql = (queryRaw.mock.calls[0]![0] as string[]).join('?');
    expect(sql).toContain('"role", "reportsToId"');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('an archive of a platform admin locks the admin set before the person and goes through with another admin left', async () => {
    findFirst.mockResolvedValueOnce(person('BOSS', null));
    count.mockResolvedValueOnce(1);
    queryRaw
      .mockResolvedValueOnce([{ id: id(5) }, { id: id(6) }])
      .mockResolvedValueOnce([{ role: 'BOSS', reportsToId: null }]);
    await service.archive(BOSS, id(5));
    const first = (queryRaw.mock.calls[0]![0] as string[]).join('?');
    const second = (queryRaw.mock.calls[1]![0] as string[]).join('?');
    expect(first).toContain('"platformAdmin" = true');
    expect(first).toContain('"archivedAt" IS NULL');
    expect(first).toContain('FOR UPDATE');
    expect(second).toContain('"role", "reportsToId"');
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: id(5) },
        data: { archivedAt: expect.any(Date) },
      }),
    );
    expect(logOne).toHaveBeenCalledWith({
      data: { userId: id(5), kind: 'ARCHIVE', changedById: BOSS.id },
    });
  });

  it('the last-admin refusal names the fix and takes no person lock', async () => {
    findFirst.mockResolvedValueOnce(person('BOSS', null));
    count.mockResolvedValueOnce(1);
    queryRaw.mockResolvedValueOnce([{ id: id(5) }]);
    await expect(service.archive(BOSS, id(5))).rejects.toMatchObject({
      message:
        'This person is the last platform admin. Make another Owner a platform admin first.',
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });
});
