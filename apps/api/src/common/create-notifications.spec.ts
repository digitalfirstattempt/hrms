import { createNotifications } from './create-notifications.js';
import { runAsActor } from './request-actor.js';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';

describe('createNotifications (T-788, D-124)', () => {
  let findMany: ReturnType<typeof vi.fn>;
  let createMany: ReturnType<typeof vi.fn>;
  let offKinds: ReturnType<typeof vi.fn>;
  let rules: ReturnType<typeof vi.fn>;
  let createManyAndReturn: ReturnType<typeof vi.fn>;
  let emails: ReturnType<typeof vi.fn>;
  let db: Parameters<typeof createNotifications>[0];

  beforeEach(() => {
    findMany = vi.fn();
    createMany = vi.fn().mockResolvedValue({ count: 1 });
    offKinds = vi.fn().mockResolvedValue([]);
    rules = vi.fn().mockResolvedValue([]);
    createManyAndReturn = vi.fn(({ data }: { data: { userId: string }[] }) =>
      Promise.resolve(data.map((row, i) => ({ id: `n${i}`, ...row }))),
    );
    emails = vi.fn().mockResolvedValue({ count: 0 });
    db = {
      user: { findMany },
      notification: { createMany, createManyAndReturn },
      platformNotificationEvent: { findMany: offKinds },
      notificationEventSetting: { findMany: rules },
      notificationEmail: { createMany: emails },
    } as unknown as typeof db;
  });

  it('writes nothing for a kind the platform switched off (T-1633)', async () => {
    offKinds.mockResolvedValueOnce([{ kind: 'TASK_ASSIGNED' }]);
    await createNotifications(db, [
      { userId: A, kind: 'TASK_ASSIGNED', message: 'm' },
    ]);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('writes a row for each recipient', async () => {
    const rows = [{ userId: A, kind: 'TASK_ASSIGNED' as const, message: 'm' }];
    await expect(createNotifications(db, rows)).resolves.toBe(1);
    expect(createMany).toHaveBeenCalledWith({
      data: rows,
      skipDuplicates: undefined,
    });
  });

  it('writes a row for every person even when a mute is still stored (T-2335, D-22335)', async () => {
    const rows = [
      { userId: A, kind: 'MEETING_INVITED' as const, message: 'm' },
      { userId: B, kind: 'MEETING_INVITED' as const, message: 'm' },
      { userId: A, kind: 'TASK_ASSIGNED' as const, message: 'm' },
    ];
    await expect(createNotifications(db, rows)).resolves.toBe(1);
    expect(createMany).toHaveBeenCalledWith({
      data: rows,
      skipDuplicates: undefined,
    });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('passes skipDuplicates through and does nothing for no rows', async () => {
    await createNotifications(
      db,
      [{ userId: A, kind: 'TASK_ASSIGNED', message: 'm' }],
      { skipDuplicates: true },
    );
    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    await expect(createNotifications(db, [])).resolves.toBe(0);
    expect(createMany).toHaveBeenCalledTimes(1);
  });

  describe('popup kinds are emailed by default (T-2343, D-22343)', () => {
    const AGENCY = '00000000-0000-4000-8000-0000000000aa';
    const person = {
      id: A,
      name: 'Deepa',
      agencyId: AGENCY,
      role: 'ACCOUNTS',
      archivedAt: null,
    };
    const due = {
      userId: A,
      kind: 'INCENTIVE_DUE' as const,
      message: 'Incentive of ₹5,000 is due.',
    };

    it('queues one email to the person, no CC, when the agency has no rule', async () => {
      findMany.mockResolvedValueOnce([person]);
      await expect(
        createNotifications(db, [
          due,
          { userId: A, kind: 'TASK_ASSIGNED', message: 't' },
        ]),
      ).resolves.toBe(2);
      expect(createMany).not.toHaveBeenCalled();
      expect(emails).toHaveBeenCalledWith({
        data: [
          {
            agencyId: AGENCY,
            userId: A,
            kind: 'INCENTIVE_DUE',
            subject: 'Incentive due',
            text: due.message,
            cc: [],
          },
        ],
      });
    });

    it('queues none when the Owner switched email off, and none for a row already written', async () => {
      rules.mockResolvedValueOnce([
        {
          agencyId: AGENCY,
          kind: 'INCENTIVE_DUE',
          inApp: true,
          email: false,
          recipientRoles: [],
          recipientUserIds: [],
          ccEmails: [],
        },
      ]);
      findMany.mockResolvedValueOnce([person]);
      await createNotifications(db, [due]);
      expect(emails).not.toHaveBeenCalled();

      findMany.mockResolvedValueOnce([person]);
      createManyAndReturn.mockResolvedValueOnce([]);
      await expect(
        createNotifications(db, [due], { skipDuplicates: true }),
      ).resolves.toBe(0);
      expect(emails).not.toHaveBeenCalled();
    });
  });

  describe('agency delivery rules (T-2148, D-2148)', () => {
    const AGENCY = '00000000-0000-4000-8000-0000000000aa';
    const C = '00000000-0000-4000-8000-000000000003';
    const rule = (over: object = {}) => ({
      agencyId: AGENCY,
      kind: 'EXPENSE_ASKED',
      inApp: true,
      email: false,
      recipientRoles: [],
      recipientUserIds: [],
      ccEmails: [],
      ...over,
    });
    const person = (id: string, role: string, over: object = {}) => ({
      id,
      name: `Deepa ${id.slice(-1)}`,
      agencyId: AGENCY,
      role,
      archivedAt: null,
      ...over,
    });
    const row = {
      userId: A,
      kind: 'EXPENSE_ASKED' as const,
      message: 'Deepa logged an expense for your approval: Taxi, ₹1,200.',
    };

    it('copies the notice to extra recipients, hiding amounts from roles outside finance', async () => {
      rules.mockResolvedValueOnce([
        rule({ recipientRoles: ['TL'], recipientUserIds: [C] }),
      ]);
      findMany.mockResolvedValueOnce([
        person(A, 'MANAGER'),
        person(B, 'TL'),
        person(C, 'ACCOUNTS'),
      ]);
      await expect(createNotifications(db, [row])).resolves.toBe(3);
      expect(createMany).not.toHaveBeenCalled();
      expect(createManyAndReturn).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ data: [row] }),
      );
      expect(createManyAndReturn).toHaveBeenNthCalledWith(2, {
        data: [
          {
            ...row,
            userId: B,
            message:
              'Copy of a notice to Deepa 1: Deepa logged an expense for your approval: Taxi, ₹ (hidden).',
          },
          {
            ...row,
            userId: C,
            message: `Copy of a notice to Deepa 1: ${row.message}`,
          },
        ],
        select: expect.any(Object),
        skipDuplicates: true,
      });
      expect(emails).not.toHaveBeenCalled();
    });

    it('never copies to an archived person or one already told', async () => {
      rules.mockResolvedValueOnce([
        rule({ kind: 'TASK_ASSIGNED', recipientRoles: ['TL', 'MANAGER'] }),
      ]);
      findMany.mockResolvedValueOnce([
        person(A, 'MANAGER'),
        person(B, 'TL', { archivedAt: new Date() }),
      ]);
      await createNotifications(db, [
        { userId: A, kind: 'TASK_ASSIGNED', message: 'm' },
      ]);
      expect(createManyAndReturn).toHaveBeenCalledTimes(1);
    });

    it('copies one event once to an extra recipient, whatever each told person reads (cover, reuse)', async () => {
      rules.mockResolvedValueOnce([
        rule({ kind: 'CLIENT_COVER', recipientRoles: ['RECRUITER'] }),
      ]);
      findMany.mockResolvedValueOnce([
        person(A, 'RECRUITER'),
        person(B, 'RECRUITER'),
        person(C, 'RECRUITER'),
      ]);
      const moment = {
        kind: 'CLIENT_COVER' as const,
        documentKey: 'client-cover:1:started',
      };
      await expect(
        createNotifications(db, [
          { ...moment, userId: A, message: 'You cover Deepa 2.' },
          { ...moment, userId: B, message: 'Deepa 1 covers for you.' },
        ]),
      ).resolves.toBe(3);
      // A and B are each told once in their own words; only C gets a copy, and one.
      expect(createManyAndReturn).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          data: [
            {
              ...moment,
              userId: C,
              message: 'Copy of a notice to Deepa 1: You cover Deepa 2.',
            },
          ],
        }),
      );
    });

    it('copies each distinct event of one call, and keeps a finance kind to Owner and Accounts', async () => {
      rules.mockResolvedValueOnce([
        rule({
          kind: 'VENDOR_PAYOUT_DUE',
          recipientRoles: ['RECRUITER', 'ACCOUNTS'],
        }),
      ]);
      const D = '00000000-0000-4000-8000-000000000004';
      findMany.mockResolvedValueOnce([
        person(A, 'MANAGER'),
        person(B, 'RECRUITER'),
        person(D, 'ACCOUNTS'),
      ]);
      const due = (key: string) => ({
        userId: A,
        kind: 'VENDOR_PAYOUT_DUE' as const,
        documentKey: key,
        message: `Payout ${key} is due.`,
      });
      await createNotifications(db, [due('p1'), due('p2')]);
      expect(createManyAndReturn).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          data: [
            {
              ...due('p1'),
              userId: D,
              message: 'Copy of a notice to Deepa 1: Payout p1 is due.',
            },
            {
              ...due('p2'),
              userId: D,
              message: 'Copy of a notice to Deepa 1: Payout p2 is due.',
            },
          ],
        }),
      );
    });

    it('queues an email per written notice, CC with amounts hidden', async () => {
      rules.mockResolvedValueOnce([
        rule({ email: true, ccEmails: ['accounts@example.test'] }),
      ]);
      findMany.mockResolvedValueOnce([person(A, 'BOSS')]);
      await createNotifications(db, [row]);
      expect(emails).toHaveBeenCalledWith({
        data: [
          {
            agencyId: AGENCY,
            userId: A,
            kind: 'EXPENSE_ASKED',
            subject: 'Expense asked',
            text: 'Deepa logged an expense for your approval: Taxi, ₹ (hidden).',
            cc: ['accounts@example.test'],
          },
        ],
      });
    });

    it('in-app off writes a hidden row only when an email needs it', async () => {
      rules.mockResolvedValueOnce([
        rule({ kind: 'TASK_ASSIGNED', inApp: false, email: true }),
      ]);
      findMany.mockResolvedValueOnce([person(A, 'TL')]);
      const task = { userId: A, kind: 'TASK_ASSIGNED' as const, message: 'm' };
      await createNotifications(db, [task]);
      expect(createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({ data: [{ ...task, hidden: true }] }),
      );
      expect(emails).toHaveBeenCalledTimes(1);

      rules.mockResolvedValueOnce([
        rule({ kind: 'TASK_ASSIGNED', inApp: false, email: false }),
      ]);
      findMany.mockResolvedValueOnce([person(A, 'TL')]);
      createManyAndReturn.mockClear();
      await expect(createNotifications(db, [task])).resolves.toBe(0);
      expect(createManyAndReturn).not.toHaveBeenCalled();
    });

    it('a required kind keeps its in-app notice even with a stored off', async () => {
      rules.mockResolvedValueOnce([rule({ inApp: false })]);
      findMany.mockResolvedValueOnce([person(A, 'MANAGER')]);
      await expect(createNotifications(db, [row])).resolves.toBe(1);
      expect(createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({ data: [row] }),
      );
    });

    describe('a Manager and their own clients (T-2168a, D-22168a)', () => {
      const INVOICE = '00000000-0000-4000-8000-0000000000e1';
      const CLIENT = '00000000-0000-4000-8000-0000000000c1';
      let clients: ReturnType<typeof vi.fn>;
      let invoices: ReturnType<typeof vi.fn>;

      beforeEach(() => {
        clients = vi
          .fn()
          .mockResolvedValue([{ id: CLIENT, agencyId: AGENCY, managerId: B }]);
        invoices = vi.fn().mockResolvedValue([
          {
            id: INVOICE,
            client: { id: CLIENT, agencyId: AGENCY, managerId: B },
          },
        ]);
        Object.assign(db, {
          client: { findMany: clients },
          invoice: { findMany: invoices },
        });
      });

      it("copies a client finance notice with its amount only to the client's own Manager", async () => {
        rules.mockResolvedValueOnce([
          rule({ kind: 'INVOICE_OVERDUE', recipientRoles: ['MANAGER'] }),
        ]);
        findMany.mockResolvedValueOnce([
          person(A, 'ACCOUNTS'),
          person(B, 'MANAGER'),
          person(C, 'MANAGER'),
        ]);
        const overdue = {
          userId: A,
          kind: 'INVOICE_OVERDUE' as const,
          invoiceId: INVOICE,
          message: 'Invoice INV-0001 of ₹50,000 is 3 days overdue.',
        };
        await expect(createNotifications(db, [overdue])).resolves.toBe(2);
        expect(invoices).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              id: { in: [INVOICE] },
              client: { agencyId: { in: [AGENCY] } },
            },
          }),
        );
        expect(createManyAndReturn).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            data: [
              {
                ...overdue,
                userId: B,
                message: `Copy of a notice to Deepa 1: ${overdue.message}`,
              },
            ],
          }),
        );
      });

      it.each([
        'WRITE_OFF_ASKED',
        'WRITE_OFF_DECIDED',
        'DISPUTE_ASKED',
        'DISPUTE_DECIDED',
        'INVOICE_APPROVAL_ASKED',
        'INVOICE_APPROVAL_DECIDED',
        'COLLECTION_ESCALATED',
        'RATE_ESCALATION_DUE',
        'INVOICE_EXPECTED_DUE',
      ] as const)(
        "copies %s, stamped with its client, to that client's Manager and no other (T-2168aa)",
        async (kind) => {
          rules.mockResolvedValueOnce([
            rule({ kind, recipientRoles: ['MANAGER'] }),
          ]);
          findMany.mockResolvedValueOnce([
            person(A, 'ACCOUNTS'),
            person(B, 'MANAGER'),
            person(C, 'MANAGER'),
          ]);
          const notice = {
            userId: A,
            kind,
            clientId: CLIENT,
            message: '₹600 on invoice INV-0009 of Deepa Textiles.',
          };
          await expect(createNotifications(db, [notice])).resolves.toBe(2);
          expect(createManyAndReturn).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
              data: [
                {
                  ...notice,
                  userId: B,
                  message: `Copy of a notice to Deepa 1: ${notice.message}`,
                },
              ],
            }),
          );
        },
      );

      it("shows a Manager the amounts of a notice about their client and hides another Manager's", async () => {
        rules.mockResolvedValueOnce([
          rule({ kind: 'CLIENT_COVER', recipientRoles: ['MANAGER'] }),
        ]);
        findMany.mockResolvedValueOnce([
          person(A, 'BOSS'),
          person(B, 'MANAGER'),
          person(C, 'MANAGER'),
        ]);
        const cover = {
          userId: A,
          kind: 'CLIENT_COVER' as const,
          clientId: CLIENT,
          message: 'Deepa covers a client billing ₹10,000 a month.',
        };
        await createNotifications(db, [cover]);
        expect(createManyAndReturn).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            data: [
              {
                ...cover,
                userId: B,
                message: `Copy of a notice to Deepa 1: ${cover.message}`,
              },
              {
                ...cover,
                userId: C,
                message:
                  'Copy of a notice to Deepa 1: Deepa covers a client billing ₹ (hidden) a month.',
              },
            ],
          }),
        );
      });

      it('never copies a pay notice to a Manager, and reads no client when no Manager is a recipient', async () => {
        rules.mockResolvedValueOnce([
          rule({ kind: 'PAYSLIP_READY', recipientRoles: ['MANAGER'] }),
        ]);
        findMany.mockResolvedValueOnce([
          person(A, 'ACCOUNTS'),
          person(B, 'MANAGER'),
        ]);
        await expect(
          createNotifications(db, [
            {
              userId: A,
              kind: 'PAYSLIP_READY',
              clientId: CLIENT,
              message: 'Your payslip of ₹40,000 is ready.',
            },
          ]),
        ).resolves.toBe(1);

        rules.mockResolvedValueOnce([
          rule({ kind: 'INVOICE_OVERDUE', recipientRoles: ['ACCOUNTS'] }),
        ]);
        findMany.mockResolvedValueOnce([
          person(A, 'BOSS'),
          person(C, 'ACCOUNTS'),
        ]);
        clients.mockClear();
        invoices.mockClear();
        await createNotifications(db, [
          {
            userId: A,
            kind: 'INVOICE_OVERDUE',
            invoiceId: INVOICE,
            message: 'm',
          },
        ]);
        expect(clients).not.toHaveBeenCalled();
        expect(invoices).not.toHaveBeenCalled();
      });
    });
  });
});

describe('createNotifications: the Owner sees every business event (T-2450, D-22450)', () => {
  const AGENCY = 'agency-1';
  const OWNER = '00000000-0000-4000-8000-0000000000a1';
  const OWNER_2 = '00000000-0000-4000-8000-0000000000a2';
  const RECRUITER = '00000000-0000-4000-8000-0000000000b1';
  const person = (id: string, role: string, over: object = {}) => ({
    id,
    name: `Deepa ${id.slice(-2)}`,
    agencyId: AGENCY,
    role,
    archivedAt: null,
    ...over,
  });
  const joined = {
    userId: RECRUITER,
    kind: 'CANDIDATE_JOINED' as const,
    message: 'Deepa joined Acme Textiles.',
  };

  function build(people: object[], stored: object[] = []) {
    const userFindMany = vi.fn().mockResolvedValue(people);
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const createManyAndReturn = vi.fn(
      ({ data }: { data: { userId: string }[] }) =>
        Promise.resolve(data.map((row, i) => ({ id: `n${i}`, ...row }))),
    );
    const emails = vi.fn().mockResolvedValue({ count: 0 });
    const db = {
      user: { findMany: userFindMany },
      client: { findMany: vi.fn().mockResolvedValue([]) },
      invoice: { findMany: vi.fn().mockResolvedValue([]) },
      notification: { createMany, createManyAndReturn },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue(stored) },
      notificationEmail: { createMany: emails },
    } as unknown as Parameters<typeof createNotifications>[0];
    return { db, userFindMany, createMany, createManyAndReturn, emails };
  }

  it('copies a joined notice to every active Owner of the agency, naming who it was for', async () => {
    const { db, createMany } = build([
      person(RECRUITER, 'RECRUITER'),
      person(OWNER, 'BOSS'),
      person(OWNER_2, 'BOSS'),
    ]);
    await expect(createNotifications(db, [joined])).resolves.toBe(2);
    expect(createMany).toHaveBeenNthCalledWith(1, {
      data: [joined],
      skipDuplicates: undefined,
    });
    expect(createMany).toHaveBeenNthCalledWith(2, {
      data: [
        {
          ...joined,
          userId: OWNER,
          message: `Copy of a notice to Deepa b1: ${joined.message}`,
        },
        {
          ...joined,
          userId: OWNER_2,
          message: `Copy of a notice to Deepa b1: ${joined.message}`,
        },
      ],
      skipDuplicates: true,
    });
  });

  it('reads only the Owners of the agencies the rows are for, active ones', async () => {
    const { db, userFindMany } = build([person(RECRUITER, 'RECRUITER')]);
    await createNotifications(db, [joined]);
    expect(userFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { id: { in: [RECRUITER] } },
            {
              role: 'BOSS',
              archivedAt: null,
              agency: { users: { some: { id: { in: [RECRUITER] } } } },
            },
          ],
        },
      }),
    );
  });

  it('does not copy to an Owner the call already tells, an archived Owner or an Owner of another agency', async () => {
    const { db, createMany } = build([
      person(RECRUITER, 'RECRUITER'),
      person(OWNER, 'BOSS', { archivedAt: new Date() }),
      person(OWNER_2, 'BOSS', { agencyId: 'agency-2' }),
    ]);
    await expect(createNotifications(db, [joined])).resolves.toBe(1);
    expect(createMany).toHaveBeenCalledTimes(1);

    const told = build([person(OWNER, 'BOSS')]);
    await createNotifications(told.db, [{ ...joined, userId: OWNER }]);
    expect(told.createMany).toHaveBeenCalledTimes(1);
  });

  it('never copies to the person whose request it is (the Owner moving a candidate)', async () => {
    const { db, createMany } = build([
      person(RECRUITER, 'RECRUITER'),
      person(OWNER, 'BOSS'),
      person(OWNER_2, 'BOSS'),
    ]);
    await runAsActor(OWNER, () => createNotifications(db, [joined]));
    const copies = createMany.mock.calls[1]![0] as {
      data: { userId: string }[];
    };
    expect(copies.data.map((r) => r.userId)).toEqual([OWNER_2]);
  });

  it.each([
    'PAYSLIP_READY',
    'LEAVE_DECIDED',
    'TASK_ASSIGNED',
    'MEETING_INVITED',
    'PLATFORM_INVOICE_OVERDUE',
  ] as const)('does not copy a %s notice to the Owner', async (kind) => {
    const { db, userFindMany, createMany } = build([person(OWNER, 'BOSS')]);
    await createNotifications(db, [{ userId: RECRUITER, kind, message: 'm' }]);
    expect(userFindMany).not.toHaveBeenCalled();
    expect(createMany).toHaveBeenCalledTimes(1);
  });

  it('reads money as written for the Owner, who is a money role', async () => {
    const { db, createMany } = build([
      person(RECRUITER, 'ACCOUNTS'),
      person(OWNER, 'BOSS'),
    ]);
    const receipt = {
      userId: RECRUITER,
      kind: 'RECEIPT_POSTED' as const,
      message: 'Receipt of ₹1,200 posted.',
    };
    await createNotifications(db, [receipt]);
    const copies = createMany.mock.calls[1]![0] as {
      data: { message: string }[];
    };
    expect(copies.data[0]!.message).toBe(
      'Copy of a notice to Deepa b1: Receipt of ₹1,200 posted.',
    );
  });

  it('copies one event once however many people it tells', async () => {
    const { db, createMany } = build([
      person(RECRUITER, 'RECRUITER'),
      person('00000000-0000-4000-8000-0000000000b2', 'TL'),
      person(OWNER, 'BOSS'),
    ]);
    await createNotifications(db, [
      joined,
      { ...joined, userId: '00000000-0000-4000-8000-0000000000b2' },
    ]);
    const copies = createMany.mock.calls[1]![0] as { data: unknown[] };
    expect(copies.data).toHaveLength(1);
  });

  it('keeps the copy when the agency stored a rule that names no Owner', async () => {
    const { db, createManyAndReturn } = build(
      [person(RECRUITER, 'RECRUITER'), person(OWNER, 'BOSS')],
      [
        {
          agencyId: AGENCY,
          kind: 'CANDIDATE_JOINED',
          inApp: true,
          email: false,
          recipientRoles: ['TL'],
          recipientUserIds: [],
          ccEmails: [],
        },
      ],
    );
    await createNotifications(db, [joined]);
    const copies = createManyAndReturn.mock.calls[1]![0] as {
      data: { userId: string }[];
    };
    expect(copies.data.map((r) => r.userId)).toEqual([OWNER]);
  });

  it('writes no copy when the Owner switched the kind off in-app', async () => {
    const { db, createManyAndReturn } = build(
      [person(RECRUITER, 'RECRUITER'), person(OWNER, 'BOSS')],
      [
        {
          agencyId: AGENCY,
          kind: 'CANDIDATE_JOINED',
          inApp: false,
          email: false,
          recipientRoles: [],
          recipientUserIds: [],
          ccEmails: [],
        },
      ],
    );
    await expect(createNotifications(db, [joined])).resolves.toBe(0);
    expect(createManyAndReturn).not.toHaveBeenCalled();
  });

  it('copies a popup kind through the default rule, emailed like the original', async () => {
    const { db, createManyAndReturn, emails } = build([
      person(RECRUITER, 'ACCOUNTS'),
      person(OWNER, 'BOSS'),
    ]);
    await createNotifications(db, [
      { userId: RECRUITER, kind: 'INCENTIVE_DUE', message: 'Incentive due.' },
    ]);
    const copies = createManyAndReturn.mock.calls[1]![0] as {
      data: { userId: string }[];
    };
    expect(copies.data.map((r) => r.userId)).toEqual([OWNER]);
    expect(emails).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ userId: RECRUITER, kind: 'INCENTIVE_DUE' }),
        expect.objectContaining({ userId: OWNER, kind: 'INCENTIVE_DUE' }),
      ],
    });
  });

  it('never copies a joining handoff, which asks one person to act', async () => {
    const { db, userFindMany } = build([person(OWNER, 'BOSS')]);
    await createNotifications(db, [
      { userId: RECRUITER, kind: 'JOINING_HANDOFF', message: 'm' },
    ]);
    // A popup kind still takes the rule path (its email), but the Owner is not a recipient.
    const people = userFindMany.mock.calls[0]![0] as {
      where: { OR: unknown[] };
    };
    expect(people.where.OR).toHaveLength(2);
  });
});
