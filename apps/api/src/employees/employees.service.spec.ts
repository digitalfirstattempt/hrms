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
      reportingLineError({ id: id(9), role: 'TL' }, manager('MANAGER'), []),
    ).toBe(loop);
    expect(
      reportingLineError({ id: id(1), role: 'TL' }, manager('MANAGER'), [
        id(5),
        id(1),
      ]),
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
  const BOSS = { id: id(1), role: 'BOSS' as const };
  const MANAGER = { id: id(2), role: 'MANAGER' as const };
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
      user: { update, count },
      client: { count: clientCount },
      vendor: { count: vendorCount },
      userChange: { createMany: logMany, create: logOne },
      $queryRaw: queryRaw,
    };
    const prisma = {
      user: { findFirst, create, update },
      vendorUser: { findUnique: vendorLoginFind },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    } as unknown as PrismaService;
    service = new EmployeesService(prisma, {
      get: vi.fn(),
    } as unknown as AppSettingsService);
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

    it('an archive refuses, and logs nothing, when a report arrived since the check', async () => {
      findFirst.mockResolvedValueOnce(person('TL', id(2)));
      queryRaw.mockResolvedValueOnce([{ role: 'TL', reportsToId: id(2) }]);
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
    caller: { id: string; role: Role },
    archived?: boolean,
  ) => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = {
      user: { findMany, count: vi.fn().mockResolvedValue(0) },
      $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    } as unknown as PrismaService;
    const service = new EmployeesService(prisma, {
      get: vi.fn(),
    } as unknown as AppSettingsService);
    await service.list(caller, { page: 1, pageSize: 10, archived });
    const [args] = findMany.mock.calls[0] as [{ where: { AND: unknown[] } }];
    return args.where.AND;
  };

  it('lists only active people by default', async () => {
    expect(await run({ id: id(1), role: 'BOSS' })).toEqual([
      { archivedAt: null },
    ]);
    expect(await run({ id: id(1), role: 'BOSS' }, false)).toEqual([
      { archivedAt: null },
    ]);
  });

  it("lists archived people inside the caller's edit scope with archived=true", async () => {
    expect(await run({ id: id(1), role: 'BOSS' }, true)).toEqual([
      { archivedAt: { not: null } },
      {},
    ]);
    const manager = await run({ id: id(2), role: 'MANAGER' }, true);
    expect(manager[0]).toEqual({ archivedAt: { not: null } });
    expect(manager[1]).toEqual(
      expect.objectContaining({
        OR: [{ reportsToId: id(2) }, { reportsTo: { reportsToId: id(2) } }],
      }),
    );
  });

  it('gives a role with no edit scope a filter that matches nobody', async () => {
    const tl = await run({ id: id(3), role: 'TL' }, true);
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
  const BOSS = { id: id(1), role: 'BOSS' as const };
  const ACCOUNTS = { id: id(2), role: 'ACCOUNTS' as const };
  let lockRow: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let logChange: ReturnType<typeof vi.fn>;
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
    const tx = {
      $queryRaw: lockRow,
      user: { update },
      salaryChange: { create: logChange },
    };
    const prisma = {
      $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    } as unknown as PrismaService;
    service = new EmployeesService(prisma, {
      get: rule,
    } as unknown as AppSettingsService);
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

  it('logs nothing when the amount is unchanged', async () => {
    lockRow.mockResolvedValueOnce([
      { salaryPaise: 3_500_000, role: 'RECRUITER' },
    ]);
    await service.setSalary(BOSS, id(5), { salaryPaise: 3_500_000 });
    expect(logChange).not.toHaveBeenCalled();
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
    const service = new EmployeesService(prisma, {
      get: vi.fn(),
    } as unknown as AppSettingsService);

    await expect(service.orgTree()).rejects.toThrow(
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

describe('EmployeesService: paths the main suite leaves out', () => {
  const BOSS = { id: id(1), role: 'BOSS' as const };
  const MANAGER = { id: id(2), role: 'MANAGER' as const };
  const TL = { id: id(3), role: 'TL' as const };
  const ZERO = { reports: 0, managedClients: 0, ownedVendors: 0 };
  const joined = new Date('2025-02-01T00:00:00.000Z');
  const TODAY = new Date('2026-11-03T00:00:00.000Z');
  const YESTERDAY = new Date('2026-11-02T00:00:00.000Z');
  const row = (role: Role, reportsToId: string | null) => ({
    id: id(5),
    role,
    reportsToId,
    _count: ZERO,
  });
  const activeManager = (
    n: number,
    role: Role,
    reportsToId: string | null,
  ) => ({
    id: id(n),
    role,
    archivedAt: null,
    reportsToId,
  });
  const parent = (reportsToId: string | null) => ({ reportsToId });
  const newPerson = {
    name: 'Deepa',
    email: 'deepa@example.test',
    password: 'long-enough',
    role: 'RECRUITER' as const,
    reportsToId: id(3),
    employeeType: 'FULL_TIME' as const,
    paymentFrequency: 'MONTHLY' as const,
    joiningDate: '2025-02-01',
  };

  let findFirst: ReturnType<typeof vi.fn>;
  let findMany: ReturnType<typeof vi.fn>;
  let count: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let clientCount: ReturnType<typeof vi.fn>;
  let vendorCount: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let logMany: ReturnType<typeof vi.fn>;
  let logOne: ReturnType<typeof vi.fn>;
  let changeFindMany: ReturnType<typeof vi.fn>;
  let changeCount: ReturnType<typeof vi.fn>;
  let settingsGet: ReturnType<typeof vi.fn>;
  let service: EmployeesService;

  beforeEach(() => {
    findFirst = vi.fn();
    findMany = vi.fn().mockResolvedValue([]);
    count = vi.fn().mockResolvedValue(0);
    create = vi
      .fn()
      .mockResolvedValue({ id: id(10), joiningDate: null, archivedAt: null });
    update = vi
      .fn()
      .mockResolvedValue({ id: id(5), joiningDate: null, archivedAt: null });
    clientCount = vi.fn().mockResolvedValue(0);
    vendorCount = vi.fn().mockResolvedValue(0);
    queryRaw = vi.fn();
    logMany = vi.fn();
    logOne = vi.fn();
    changeFindMany = vi.fn().mockResolvedValue([]);
    changeCount = vi.fn().mockResolvedValue(0);
    settingsGet = vi.fn();
    const tx = {
      user: { update, count },
      client: { count: clientCount },
      vendor: { count: vendorCount },
      userChange: { createMany: logMany, create: logOne },
      $queryRaw: queryRaw,
    };
    const prisma = {
      user: { findFirst, findMany, count, create, update },
      userChange: { findMany: changeFindMany, count: changeCount },
      vendorUser: { findUnique: vi.fn().mockResolvedValue(null) },
      $transaction: (
        arg: ((client: typeof tx) => unknown) | Promise<unknown>[],
      ) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg)),
    } as unknown as PrismaService;
    service = new EmployeesService(prisma, {
      get: settingsGet,
    } as unknown as AppSettingsService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('list (T-417, T-451)', () => {
    const joinedRow = (n: number, extra: Record<string, unknown> = {}) => ({
      id: id(n),
      name: `Deepa ${n}`,
      email: `deepa${n}@example.test`,
      role: 'RECRUITER',
      reportsTo: null,
      joiningDate: joined,
      department: null,
      designation: null,
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
      shiftStartMinute: null,
      shiftEndMinute: null,
      archivedAt: null,
      ...extra,
    });

    it('filters by role and searches name, email, designation and department', async () => {
      await service.list(BOSS, {
        page: 1,
        pageSize: 10,
        q: 'deep',
        role: 'TL',
      });
      expect(findMany.mock.calls[0][0].where).toEqual({
        AND: [
          { archivedAt: null },
          { role: 'TL' },
          {
            OR: [
              { name: { contains: 'deep', mode: 'insensitive' } },
              { email: { contains: 'deep', mode: 'insensitive' } },
              { designation: { contains: 'deep', mode: 'insensitive' } },
              { department: { contains: 'deep', mode: 'insensitive' } },
            ],
          },
        ],
      });
    });

    it('skips the attendance lookup for an empty page', async () => {
      const page = await service.list(BOSS, { page: 1, pageSize: 10 });
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(page.items).toEqual([]);
    });

    it("marks each person with today's attendance status (T-417)", async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-03T04:30:00Z')); // 10:00 in Asia/Kolkata
      findMany
        .mockResolvedValueOnce([
          joinedRow(1),
          joinedRow(2),
          joinedRow(3),
          joinedRow(4),
        ])
        .mockResolvedValueOnce([
          {
            id: id(1),
            attendanceDays: [{ day: TODAY, checkOutAt: null }],
            leaveRequests: [],
          },
          {
            id: id(2),
            attendanceDays: [
              { day: TODAY, checkOutAt: new Date('2026-11-03T04:00:00Z') },
            ],
            leaveRequests: [],
          },
          {
            id: id(3),
            attendanceDays: [],
            leaveRequests: [
              {
                startDate: TODAY,
                endDate: TODAY,
                startHalf: false,
                endHalf: false,
              },
            ],
          },
          {
            id: id(4),
            attendanceDays: [],
            // Half-day leave: the person is expected the other half (T-760).
            leaveRequests: [
              {
                startDate: TODAY,
                endDate: TODAY,
                startHalf: true,
                endHalf: false,
              },
            ],
          },
        ]);
      const page = await service.list(BOSS, { page: 1, pageSize: 10 });
      expect(page.items.map((i) => [i.id, i.attendanceStatus])).toEqual([
        [id(1), 'CHECKED_IN'],
        [id(2), 'CHECKED_OUT'],
        [id(3), 'ON_LEAVE'],
        [id(4), 'NOT_CHECKED_IN'],
      ]);
    });

    it('an overnight shift counts for the day it started, not the day it is at 02:00', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-02T20:30:00Z')); // 02:00 on 3 Nov in Asia/Kolkata
      findMany
        .mockResolvedValueOnce([
          joinedRow(1, { shiftStartMinute: 1320, shiftEndMinute: 360 }),
        ])
        .mockResolvedValueOnce([
          {
            id: id(1),
            attendanceDays: [
              // Today's record is closed; it must not be the one read.
              { day: TODAY, checkOutAt: new Date('2026-11-02T20:00:00Z') },
              { day: YESTERDAY, checkOutAt: null },
            ],
            leaveRequests: [],
          },
        ]);
      const page = await service.list(BOSS, { page: 1, pageSize: 10 });
      expect(page.items[0].attendanceStatus).toBe('CHECKED_IN');
    });

    it('reports attendance only for people the caller may see (T-402)', async () => {
      findMany
        .mockResolvedValueOnce([joinedRow(1), joinedRow(5)])
        .mockResolvedValueOnce([
          { id: id(1), attendanceDays: [], leaveRequests: [] },
        ]);
      const page = await service.list(TL, { page: 1, pageSize: 10 });
      expect(page.items.map((i) => i.attendanceStatus)).toEqual([
        'NOT_CHECKED_IN',
        null,
      ]);
      expect(findMany.mock.calls[1][0].where.AND[1]).toEqual({
        OR: [{ id: TL.id }, { reportsToId: TL.id }],
      });
    });
  });

  describe('findOne (T-416, D-061)', () => {
    const detail = {
      id: id(5),
      name: 'Deepa',
      email: 'deepa@example.test',
      role: 'TL',
      reportsTo: { id: id(2), name: 'Deepa M', role: 'MANAGER' },
      joiningDate: joined,
      department: 'Talent',
      designation: 'Team Lead',
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
      shiftStartMinute: 570,
      shiftEndMinute: 1080,
      archivedAt: null,
    };

    it('returns dates as dates and shifts as HH:MM', async () => {
      findFirst.mockResolvedValueOnce(detail);
      expect(await service.findOne(TL, id(5))).toEqual({
        id: id(5),
        name: 'Deepa',
        email: 'deepa@example.test',
        role: 'TL',
        reportsTo: { id: id(2), name: 'Deepa M', role: 'MANAGER' },
        joiningDate: '2025-02-01',
        department: 'Talent',
        designation: 'Team Lead',
        employeeType: 'FULL_TIME',
        paymentFrequency: 'MONTHLY',
        shiftStart: '09:30',
        shiftEnd: '18:00',
        archivedAt: null,
      });
      findFirst.mockResolvedValueOnce({
        ...detail,
        shiftStartMinute: null,
        shiftEndMinute: null,
      });
      expect((await service.findOne(TL, id(5))).shiftStart).toBeNull();
    });

    it('selects salary only for the Owner and Accounts', async () => {
      findFirst.mockResolvedValue(detail);
      await service.findOne(BOSS, id(5));
      expect(findFirst.mock.calls[0][0].select.salaryPaise).toBe(true);
      await service.findOne(TL, id(5));
      expect(findFirst.mock.calls[1][0].select.salaryPaise).toBe(false);
    });

    it('the Owner reads archived people; a Team Lead only active ones', async () => {
      findFirst.mockResolvedValue(detail);
      await service.findOne(BOSS, id(5));
      expect(findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: id(5) }, {}],
      });
      await service.findOne(TL, id(5));
      expect(findFirst.mock.calls[1][0].where).toEqual({
        AND: [{ id: id(5) }, { archivedAt: null }],
      });
    });

    it('a Manager reads an archived person only inside their chain (T-416)', async () => {
      findFirst.mockResolvedValue(detail);
      await service.findOne(MANAGER, id(5));
      expect(findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: id(5) },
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
      });
    });

    it('is a 404 for an unknown or out-of-reach id', async () => {
      findFirst.mockResolvedValueOnce(null);
      await expect(service.findOne(TL, id(5))).rejects.toThrow(
        new NotFoundException('This person was not found.'),
      );
    });
  });

  describe('changes (T-450, D-069)', () => {
    it('lists the change log newest first, one page at a time', async () => {
      findFirst.mockResolvedValueOnce({ id: id(5) });
      changeFindMany.mockResolvedValueOnce([
        {
          id: 'c1',
          kind: 'REPORTING_LINE',
          fromRole: null,
          toRole: null,
          fromReportsTo: { id: id(3), name: 'Deepa TL', role: 'TL' },
          toReportsTo: { id: id(4), name: 'Deepa TL 2', role: 'TL' },
          changedBy: { id: id(1), name: 'Deepa O', role: 'BOSS' },
          createdAt: new Date('2026-10-01T09:00:00Z'),
        },
      ]);
      changeCount.mockResolvedValueOnce(21);
      const page = await service.changes(BOSS, id(5), {
        page: 2,
        pageSize: 20,
      });
      expect(page).toEqual({
        items: [
          {
            id: 'c1',
            kind: 'REPORTING_LINE',
            fromRole: null,
            toRole: null,
            fromReportsTo: { id: id(3), name: 'Deepa TL', role: 'TL' },
            toReportsTo: { id: id(4), name: 'Deepa TL 2', role: 'TL' },
            changedBy: { id: id(1), name: 'Deepa O', role: 'BOSS' },
            createdAt: '2026-10-01T09:00:00.000Z',
          },
        ],
        total: 21,
        page: 2,
        pageSize: 20,
      });
      expect(changeFindMany.mock.calls[0][0]).toMatchObject({
        where: { userId: id(5) },
        orderBy: [{ createdAt: 'desc' }, { kind: 'asc' }, { id: 'desc' }],
        skip: 20,
        take: 20,
      });
    });
  });

  describe('orgTree (D-013)', () => {
    const orgRow = (
      n: number,
      name: string,
      role: Role,
      reportsTo: number | null,
    ) => ({
      id: id(n),
      name,
      role,
      designation: null,
      reportsToId: reportsTo === null ? null : id(reportsTo),
    });

    it('nests active people under their managers', async () => {
      findMany.mockResolvedValueOnce([
        orgRow(3, 'Deepa R', 'RECRUITER', 2),
        orgRow(2, 'Deepa M', 'MANAGER', 1),
        orgRow(1, 'Deepa O', 'BOSS', null),
      ]);
      const tree = await service.orgTree();
      expect(findMany.mock.calls[0][0]).toMatchObject({
        where: { archivedAt: null },
        take: ORG_TREE_MAX + 1,
      });
      expect(tree).toHaveLength(1);
      expect(tree[0].reports[0].reports[0].name).toBe('Deepa R');
    });

    it('serves exactly ORG_TREE_MAX people', async () => {
      findMany.mockResolvedValueOnce(
        Array.from({ length: ORG_TREE_MAX }, (_, i) =>
          orgRow(i + 1, `Deepa ${i}`, 'RECRUITER', null),
        ),
      );
      await expect(service.orgTree()).resolves.toHaveLength(ORG_TREE_MAX);
    });
  });

  describe('create (T-106, T-406, D-028)', () => {
    /** Email is free, then the chosen manager, then the chain above them. */
    const lineUp = (...rows: unknown[]) => {
      findFirst.mockResolvedValueOnce(null);
      for (const r of rows) findFirst.mockResolvedValueOnce(r);
    };

    it('stores the shift as minutes and the joining date as a DB date', async () => {
      lineUp(
        { id: id(3), role: 'TL', archivedAt: null, reportsToId: id(2) },
        { reportsToId: id(1) },
        { reportsToId: null },
      );
      create.mockResolvedValueOnce({
        id: id(10),
        joiningDate: joined,
        archivedAt: null,
        shiftStartMinute: 570,
        shiftEndMinute: 1080,
      });
      const res = await service.create(BOSS, {
        ...newPerson,
        shiftStart: '09:30',
        shiftEnd: '18:00',
      });
      expect(create.mock.calls[0][0].data).toMatchObject({
        shiftStartMinute: 570,
        shiftEndMinute: 1080,
        joiningDate: joined,
        reportsToId: id(3),
      });
      expect(res.shiftStart).toBe('09:30');
    });

    it('a Manager creates a team lead under themselves and never sees a salary', async () => {
      lineUp(activeManager(2, 'MANAGER', id(1)), parent(null));
      await service.create(MANAGER, {
        ...newPerson,
        role: 'TL',
        reportsToId: MANAGER.id,
      });
      expect(create).toHaveBeenCalledOnce();
      expect(create.mock.calls[0][0].select.salaryPaise).toBe(false);
    });

    it('a recruiter needs a team lead', async () => {
      lineUp();
      await expect(
        service.create(BOSS, { ...newPerson, reportsToId: undefined }),
      ).rejects.toThrow(
        new BadRequestException('A Recruiter must report to a Team Lead.'),
      );
      expect(create).not.toHaveBeenCalled();
    });

    it('names a reporting manager the Owner cannot find', async () => {
      lineUp(null);
      await expect(service.create(BOSS, newPerson)).rejects.toThrow(
        new BadRequestException('That reporting manager was not found.'),
      );
      expect(create).not.toHaveBeenCalled();
    });

    it('passes a database error through; only a unique violation becomes a 409', async () => {
      lineUp(
        { id: id(3), role: 'TL', archivedAt: null, reportsToId: id(2) },
        { reportsToId: id(1) },
        { reportsToId: null },
      );
      create.mockRejectedValueOnce(new Error('connection lost'));
      const error = await service
        .create(BOSS, newPerson)
        .catch((e: unknown) => e);
      expect(error).toEqual(new Error('connection lost'));
      expect(error).not.toBeInstanceOf(ConflictException);
    });

    it('stops walking up the reporting chain after MAX_CHAIN_DEPTH (10) people', async () => {
      let lookups = 0;
      findFirst.mockImplementation(async () => {
        lookups += 1;
        if (lookups === 1) return null; // email is free
        if (lookups === 2) {
          return {
            id: id(2),
            role: 'MANAGER',
            archivedAt: null,
            reportsToId: id(100),
          };
        }
        return { reportsToId: id(100 + lookups) };
      });
      await service.create(BOSS, { ...newPerson, role: 'TL' });
      // One lookup for the email, one for the manager, then ten up the chain.
      expect(lookups).toBe(12);
      expect(create).toHaveBeenCalledOnce();
    });
  });

  describe('update (T-414, T-106, D-060)', () => {
    it('a Manager may not hand out the Manager role', async () => {
      findFirst.mockResolvedValueOnce(row('RECRUITER', id(2)));
      await expect(
        service.update(MANAGER, id(5), { role: 'MANAGER' }),
      ).rejects.toThrow(
        new ForbiddenException(
          'Managers can only add or edit team leads and recruiters.',
        ),
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('a role and line change logs both, and checks the person owns nothing (T-711)', async () => {
      findFirst
        .mockResolvedValueOnce(row('RECRUITER', id(3)))
        .mockResolvedValueOnce(activeManager(2, 'MANAGER', id(1)))
        .mockResolvedValueOnce(parent(null));
      queryRaw.mockResolvedValueOnce([
        { role: 'RECRUITER', reportsToId: id(3) },
      ]);
      await service.update(BOSS, id(5), {
        role: 'ACCOUNTS',
        reportsToId: id(2),
      });
      expect(logMany).toHaveBeenCalledWith({
        data: [
          {
            userId: id(5),
            kind: 'ROLE',
            fromRole: 'RECRUITER',
            toRole: 'ACCOUNTS',
            changedById: BOSS.id,
          },
          {
            userId: id(5),
            kind: 'REPORTING_LINE',
            fromReportsToId: id(3),
            toReportsToId: id(2),
            changedById: BOSS.id,
          },
        ],
      });
      expect(clientCount).toHaveBeenCalledWith({
        where: { managerId: id(5), archivedAt: null },
      });
    });

    it('saves a shift as minutes and writes no change row for it', async () => {
      findFirst.mockResolvedValueOnce(row('RECRUITER', id(3)));
      await service.update(BOSS, id(5), {
        shiftStart: '22:00',
        shiftEnd: '06:00',
      });
      expect(update.mock.calls[0][0].data).toMatchObject({
        shiftStartMinute: 1320,
        shiftEndMinute: 360,
      });
      expect(logMany).not.toHaveBeenCalled();
    });

    it('refuses a shift with only one time, before anything is written', async () => {
      findFirst.mockResolvedValueOnce(row('RECRUITER', id(3)));
      await expect(
        service.update(BOSS, id(5), { shiftStart: '09:00' }),
      ).rejects.toThrow(BadRequestException);
      expect(update).not.toHaveBeenCalled();
    });

    it('checks a new email against everyone but this person', async () => {
      findFirst
        .mockResolvedValueOnce(row('RECRUITER', id(3)))
        .mockResolvedValueOnce(null);
      await service.update(BOSS, id(5), { email: 'deepa.new@example.test' });
      expect(findFirst.mock.calls[1][0].where).toEqual({
        email: 'deepa.new@example.test',
        id: { not: id(5) },
      });
      expect(update).toHaveBeenCalledOnce();
    });

    it('the Owner is told when the reporting manager is not found', async () => {
      findFirst
        .mockResolvedValueOnce(row('RECRUITER', id(3)))
        .mockResolvedValueOnce(null);
      await expect(
        service.update(BOSS, id(5), { reportsToId: id(9) }),
      ).rejects.toThrow(
        new BadRequestException('That reporting manager was not found.'),
      );
    });

    it('a Manager may only move someone under themselves or their own team leads', async () => {
      findFirst
        .mockResolvedValueOnce(row('RECRUITER', id(2)))
        .mockResolvedValueOnce(null);
      await expect(
        service.update(MANAGER, id(5), { reportsToId: id(9) }),
      ).rejects.toThrow(
        new BadRequestException(
          'Choose yourself or one of your own team leads as the reporting manager.',
        ),
      );
    });

    it('refuses a manager who reports to the person being moved', async () => {
      findFirst
        .mockResolvedValueOnce(row('TL', id(2)))
        .mockResolvedValueOnce(activeManager(4, 'MANAGER', id(5)))
        .mockResolvedValueOnce(parent(null));
      await expect(
        service.update(BOSS, id(5), { reportsToId: id(4) }),
      ).rejects.toThrow(
        new BadRequestException(
          "Someone can't report to themselves or to one of their own reports.",
        ),
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('a person archived after they were read is a 404 and nothing is written', async () => {
      findFirst
        .mockResolvedValueOnce(row('RECRUITER', id(3)))
        .mockResolvedValueOnce(activeManager(4, 'TL', id(2)))
        .mockResolvedValueOnce(parent(null));
      queryRaw.mockResolvedValueOnce([]);
      await expect(
        service.update(BOSS, id(5), { reportsToId: id(4) }),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
      expect(update).not.toHaveBeenCalled();
      expect(logMany).not.toHaveBeenCalled();
    });

    it('passes an unexpected database error through as it is', async () => {
      findFirst.mockResolvedValueOnce(row('RECRUITER', id(3)));
      update.mockRejectedValueOnce(new Error('connection lost'));
      await expect(
        service.update(BOSS, id(5), { name: 'Deepa' }),
      ).rejects.toThrow('connection lost');
    });
  });

  describe('archive (T-414, D-007)', () => {
    it('archives, logs ARCHIVE, and returns the archive time', async () => {
      const archivedAt = new Date('2026-11-03T04:30:00.000Z');
      findFirst.mockResolvedValueOnce(row('RECRUITER', id(3)));
      queryRaw.mockResolvedValueOnce([
        { role: 'RECRUITER', reportsToId: id(3) },
      ]);
      update.mockResolvedValueOnce({
        id: id(5),
        joiningDate: null,
        archivedAt,
      });
      const res = await service.archive(BOSS, id(5));
      expect(res.archivedAt).toBe('2026-11-03T04:30:00.000Z');
      expect(update.mock.calls[0][0].data).toEqual({
        archivedAt: expect.any(Date),
      });
      expect(logOne).toHaveBeenCalledWith({
        data: { userId: id(5), kind: 'ARCHIVE', changedById: BOSS.id },
      });
    });

    it('a Manager cannot archive someone outside their chain', async () => {
      findFirst.mockResolvedValueOnce(null);
      await expect(service.archive(MANAGER, id(5))).rejects.toThrow(
        NotFoundException,
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('a person archived by someone else in the meantime is a 404', async () => {
      findFirst.mockResolvedValueOnce(row('RECRUITER', id(3)));
      queryRaw.mockResolvedValueOnce([]);
      await expect(service.archive(BOSS, id(5))).rejects.toThrow(
        NotFoundException,
      );
      expect(update).not.toHaveBeenCalled();
      expect(logOne).not.toHaveBeenCalled();
    });
  });

  describe('salaryRule (T-111, D-073)', () => {
    it("reads the Owner's accountsMayTarget setting", async () => {
      settingsGet.mockResolvedValueOnce('all');
      await expect(service.salaryRule()).resolves.toEqual({
        accountsMayTarget: 'all',
      });
      expect(settingsGet).toHaveBeenCalledWith('salary.accountsMayTarget');
    });
  });
});
