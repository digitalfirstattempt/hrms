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

{
  describe('Employees: reporting lines and org tree', () => {
    it('reportingLineError names every invalid line', () => {
      const manager = { id: 'm', role: 'MANAGER' as const, archivedAt: null };
      expect(reportingLineError({ role: 'BOSS' }, null, [])).toBeNull();
      expect(reportingLineError({ role: 'BOSS' }, manager, [])).toBe(
        'The Owner reports to no one.',
      );
      expect(reportingLineError({ role: 'TL' }, null, [])).toBe(
        'A Team Lead must report to a Manager.',
      );
      expect(
        reportingLineError({ id: 'm', role: 'TL' }, manager, []),
      ).toContain("can't report to themselves");
      expect(
        reportingLineError({ id: 'x', role: 'TL' }, manager, ['q', 'x']),
      ).toContain("can't report to themselves");
      expect(
        reportingLineError(
          { role: 'TL' },
          { ...manager, archivedAt: new Date() },
          [],
        ),
      ).toBe(
        'That reporting manager has been archived. Choose someone active.',
      );
      expect(
        reportingLineError(
          { role: 'TL' },
          { ...manager, role: 'RECRUITER' },
          [],
        ),
      ).toBe('A Team Lead must report to a Manager.');
      expect(reportingLineError({ role: 'TL' }, manager, [])).toBeNull();
      expect(
        reportingLineError({ id: 'z', role: 'TL' }, manager, ['q']),
      ).toBeNull();
    });

    it('buildOrgTree makes roots of people whose manager is missing and sorts siblings by role then name', () => {
      const tree = buildOrgTree([
        {
          id: 'a',
          name: 'Deepa B',
          role: 'TL',
          designation: null,
          reportsToId: 'gone',
        },
        {
          id: 'b',
          name: 'Deepa A',
          role: 'TL',
          designation: null,
          reportsToId: null,
        },
        {
          id: 'c',
          name: 'Deepa Z',
          role: 'RECRUITER',
          designation: 'x',
          reportsToId: 'a',
        },
        {
          id: 'd',
          name: 'Deepa C',
          role: 'TL',
          designation: null,
          reportsToId: 'a',
        },
      ]);
      expect(tree.map((n) => n.id)).toEqual(['b', 'a']);
      expect(tree[1].reports.map((n) => n.id)).toEqual(['d', 'c']);
    });
  });
}
