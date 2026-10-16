import type { Role } from '@fa/shared';
import {
  announcementScope,
  attendancePeopleScope,
  attendanceScope,
  billableJoiningScope,
  billableSubmissionScope,
  candidateScope,
  dailyFeedbackScope,
  clientContactScope,
  clientScope,
  expenseScope,
  interviewScope,
  invoiceClientScope,
  invoiceClientSql,
  invoiceScope,
  joiningScope,
  leadScope,
  leaveScope,
  meetingScope,
  paymentScope,
  payslipScope,
  peopleScope,
  requirementScope,
  stageChangeScope,
  submissionScope,
  taskScope,
  userEditScope,
} from './data-scope.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const MY_MANAGER = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';
const as = (role: Role, reportsToId: string | null = MY_MANAGER) => ({
  id: ME,
  role,
  reportsToId,
});
const NOTHING = { id: { in: [] } };
const TEAM = { OR: [{ id: ME }, { reportsToId: ME }] };

describe('data scope', () => {
  describe('requirementScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      ['MANAGER', { client: { managerId: ME } }],
      ['TL', { assignments: { some: { user: TEAM } } }],
      ['RECRUITER', { assignments: { some: { userId: ME } } }],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(requirementScope(as(role))).toEqual(where);
    });
  });

  describe('clientScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      ['ACCOUNTS', {}],
      ['MANAGER', { managerId: ME }],
      [
        'TL',
        {
          OR: [
            { managerId: MY_MANAGER },
            {
              requirements: {
                some: { assignments: { some: { user: TEAM } } },
              },
            },
          ],
        },
      ],
      [
        'RECRUITER',
        { requirements: { some: { assignments: { some: { userId: ME } } } } },
      ],
    ])('%s', (role, where) => {
      expect(clientScope(as(role))).toEqual(where);
    });

    it('a TL with no manager sees only the clients of their requirements', () => {
      expect(clientScope(as('TL', null))).toEqual({
        requirements: { some: { assignments: { some: { user: TEAM } } } },
      });
    });
  });

  describe('submissionScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      ['MANAGER', { requirement: { client: { managerId: ME } } }],
      ['TL', { owner: TEAM }],
      ['RECRUITER', { ownerId: ME }],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(submissionScope(as(role))).toEqual(where);
    });
  });

  describe('candidateScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      [
        'MANAGER',
        {
          OR: [
            { ownerId: ME },
            {
              submissions: {
                some: { requirement: { client: { managerId: ME } } },
              },
            },
          ],
        },
      ],
      [
        'TL',
        { OR: [{ owner: TEAM }, { submissions: { some: { owner: TEAM } } }] },
      ],
      [
        'RECRUITER',
        {
          OR: [{ ownerId: ME }, { submissions: { some: { ownerId: ME } } }],
        },
      ],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(candidateScope(as(role))).toEqual(where);
    });
  });

  describe('userEditScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      [
        'MANAGER',
        {
          role: { in: ['TL', 'RECRUITER'] },
          OR: [{ reportsToId: ME }, { reportsTo: { reportsToId: ME } }],
        },
      ],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(userEditScope(as(role))).toEqual(where);
    });

    it('never lets a Manager edit themselves', () => {
      const where = userEditScope(as('MANAGER'));
      expect(where).not.toHaveProperty('id');
      expect(where.OR).not.toContainEqual({ id: ME });
    });
  });

  describe('expenseScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      ['ACCOUNTS', {}],
      ['MANAGER', { submittedBy: TEAM }],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
    ])('%s', (role, where) => {
      expect(expenseScope(as(role))).toEqual(where);
    });
  });

  describe('payslipScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      ['ACCOUNTS', {}],
      ['MANAGER', NOTHING],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
    ])('%s', (role, where) => {
      expect(payslipScope(as(role))).toEqual(where);
    });
  });

  describe('invoiceClientScope (T-501, D-038)', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      ['ACCOUNTS', {}],
      ['MANAGER', { managerId: ME }],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
    ])('%s', (role, where) => {
      expect(invoiceClientScope(as(role))).toEqual(where);
    });
  });

  describe('invoiceClientSql (T-519, D-961) is invoiceClientScope in SQL', () => {
    it.each<[Role, string, unknown[]]>([
      ['BOSS', 'TRUE', []],
      ['ACCOUNTS', 'TRUE', []],
      ['MANAGER', 'c."managerId" = $1', [ME]],
      ['TL', 'FALSE', []],
      ['RECRUITER', 'FALSE', []],
    ])('%s', (role, sql, values) => {
      const where = invoiceClientSql(as(role));
      expect(where.text).toBe(sql);
      expect(where.values).toEqual(values);
    });
  });

  describe('invoiceScope, paymentScope and the billable scopes follow the client', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      ['ACCOUNTS', {}],
      ['MANAGER', { managerId: ME }],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
    ])('%s', (role, client) => {
      expect(invoiceScope(as(role))).toEqual({ client });
      expect(paymentScope(as(role))).toEqual({ invoice: { client } });
      expect(billableJoiningScope(as(role))).toEqual({
        submission: { requirement: { client } },
      });
      expect(billableSubmissionScope(as(role))).toEqual({
        requirement: { client },
      });
    });
  });

  describe('announcementScope', () => {
    it('the Owner reads every announcement', () => {
      expect(announcementScope(as('BOSS'))).toEqual({});
    });

    it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s reads the Owner, themselves and two levels up their line',
      (role) => {
        expect(announcementScope(as(role))).toEqual({
          OR: [
            { createdById: ME },
            { createdBy: { role: 'BOSS' } },
            { createdBy: { reports: { some: { id: ME } } } },
            {
              createdBy: {
                reports: { some: { reports: { some: { id: ME } } } },
              },
            },
          ],
        });
      },
    );
  });

  describe('dailyFeedbackScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      [
        'MANAGER',
        {
          author: {
            OR: [{ reportsToId: ME }, { reportsTo: { reportsToId: ME } }],
          },
        },
      ],
      ['TL', { author: TEAM }],
      ['RECRUITER', { authorId: ME }],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(dailyFeedbackScope(as(role))).toEqual(where);
    });
  });

  describe('leadScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      [
        'MANAGER',
        {
          owner: {
            OR: [
              { id: ME },
              { reportsToId: ME },
              { reportsTo: { reportsToId: ME } },
            ],
          },
        },
      ],
      ['TL', { owner: TEAM }],
      ['RECRUITER', NOTHING],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(leadScope(as(role))).toEqual(where);
    });
  });

  describe.each([
    ['interviewScope', interviewScope],
    ['joiningScope', joiningScope],
    ['stageChangeScope', stageChangeScope],
  ] as const)('%s follows the submission', (_name, scope) => {
    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s',
      (role) => {
        expect(scope(as(role))).toEqual({
          submission: submissionScope(as(role)),
        });
      },
    );
  });

  describe('peopleScope', () => {
    it.each<[Role, object]>([
      ['BOSS', { role: { in: ['BOSS', 'MANAGER', 'TL', 'RECRUITER'] } }],
      [
        'MANAGER',
        {
          OR: [
            { id: ME },
            {
              role: { in: ['TL', 'RECRUITER'] },
              OR: [{ reportsToId: ME }, { reportsTo: { reportsToId: ME } }],
            },
          ],
        },
      ],
      ['TL', TEAM],
      ['RECRUITER', { id: ME }],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(peopleScope(as(role))).toEqual(where);
    });
  });

  describe('taskScope', () => {
    it('the Owner sees every task; Accounts none', () => {
      expect(taskScope(as('BOSS'))).toEqual({});
      expect(taskScope(as('ACCOUNTS'))).toEqual(NOTHING);
    });

    it.each<Role>(['MANAGER', 'TL', 'RECRUITER'])(
      'a %s sees tasks they created or whose assignee is in their people',
      (role) => {
        expect(taskScope(as(role))).toEqual({
          OR: [{ createdById: ME }, { assignee: peopleScope(as(role)) }],
        });
      },
    );
  });

  describe('meetingScope', () => {
    it('the Owner sees every meeting; Accounts none', () => {
      expect(meetingScope(as('BOSS'))).toEqual({});
      expect(meetingScope(as('ACCOUNTS'))).toEqual(NOTHING);
    });

    it.each<Role>(['MANAGER', 'TL', 'RECRUITER'])(
      'a %s sees meetings they attend or organised by their people',
      (role) => {
        expect(meetingScope(as(role))).toEqual({
          OR: [
            { attendees: { some: { userId: ME } } },
            { organizer: peopleScope(as(role)) },
          ],
        });
      },
    );
  });

  describe('clientContactScope follows the client', () => {
    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s',
      (role) => {
        expect(clientContactScope(as(role))).toEqual({
          client: clientScope(as(role)),
        });
      },
    );
  });

  describe('attendancePeopleScope', () => {
    it.each<[Role, object]>([
      ['BOSS', {}],
      [
        'MANAGER',
        {
          OR: [
            { id: ME },
            { reportsToId: ME },
            { reportsTo: { reportsToId: ME } },
          ],
        },
      ],
      ['TL', TEAM],
      ['RECRUITER', { id: ME }],
      ['ACCOUNTS', { id: ME }],
    ])('%s', (role, where) => {
      expect(attendancePeopleScope(as(role))).toEqual(where);
    });
  });

  describe('attendance and leave follow their person', () => {
    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s',
      (role) => {
        const user = attendancePeopleScope(as(role));
        expect(attendanceScope(as(role))).toEqual({ user });
        expect(leaveScope(as(role))).toEqual({ user });
      },
    );
  });

  it('fails closed for a role it does not know', () => {
    const stranger = as('VENDOR' as unknown as Role);
    expect(() => submissionScope(stranger)).toThrow();
    expect(() => clientScope(stranger)).toThrow();
    expect(() => userEditScope(stranger)).toThrow();
  });

  it.each([
    ['requirementScope', requirementScope],
    ['clientScope', clientScope],
    ['submissionScope', submissionScope],
    ['candidateScope', candidateScope],
    ['interviewScope', interviewScope],
    ['joiningScope', joiningScope],
    ['stageChangeScope', stageChangeScope],
    ['expenseScope', expenseScope],
    ['invoiceClientScope', invoiceClientScope],
    ['invoiceClientSql', invoiceClientSql],
    ['invoiceScope', invoiceScope],
    ['paymentScope', paymentScope],
    ['billableJoiningScope', billableJoiningScope],
    ['billableSubmissionScope', billableSubmissionScope],
    ['announcementScope', announcementScope],
    ['dailyFeedbackScope', dailyFeedbackScope],
    ['peopleScope', peopleScope],
    ['taskScope', taskScope],
    ['meetingScope', meetingScope],
    ['attendancePeopleScope', attendancePeopleScope],
    ['attendanceScope', attendanceScope],
    ['leaveScope', leaveScope],
  ] as const)('%s names the unknown role when it throws', (_name, scope) => {
    const stranger = as('VENDOR' as unknown as Role);
    expect(() => scope(stranger)).toThrow(
      new Error('No data scope for role VENDOR.'),
    );
  });
});
