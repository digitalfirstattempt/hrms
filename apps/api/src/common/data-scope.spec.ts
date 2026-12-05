import { RECORD_SCOPES, type Role } from '@fa/shared';
import {
  agreementClientScope,
  clientAgreementScope,
  announcementScope,
  attendancePeopleScope,
  attendanceScope,
  billableJoiningScope,
  billableSubmissionScope,
  candidateScope,
  candidateWriteScope,
  dailyFeedbackScope,
  clientContactScope,
  clientEscalationScope,
  deploymentClientScope,
  deploymentTimesheetScope,
  employeeDeploymentScope,
  escalationClientScope,
  clientScope,
  expenseScope,
  interviewScope,
  invoiceClientScope,
  invoiceClientSql,
  invoiceScope,
  joiningScope,
  offerLetterScope,
  dataLogScope,
  effectiveRecordScope,
  leadScope,
  leaveScope,
  meetingScope,
  partnerSubmissionScope,
  paymentScope,
  policyAudienceScope,
  payslipScope,
  peopleScope,
  requirementScope,
  rewardScope,
  onboardingJoiningScope,
  stageChangeScope,
  stageRequestScope,
  stageRequestWriteScope,
  submissionScope,
  submissionWriteScope,
  taskScope,
  userEditScope,
  vendorBroadcastScope,
  vendorCandidateScope,
  incentiveScope,
  vendorPayoutPortalScope,
  vendorPayoutScope,
  vendorRequirementScope,
  vendorScope,
  vendorScopeSql,
} from './data-scope.js';
import { onboardingOwnedClients } from '../clients/onboarding-owner.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const MY_MANAGER = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';
const as = (role: Role, reportsToId: string | null = MY_MANAGER) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role,
  reportsToId,
});
const AGENCY = '00000000-0000-4000-8000-000000000001';
const IN_AGENCY = { agencyId: AGENCY };
const NOTHING = { id: { in: [] } };
const TEAM = { OR: [{ id: ME }, { reportsToId: ME }] };

describe('data scope', () => {
  describe('requirementScope', () => {
    it.each<[Role, object]>([
      ['BOSS', { client: IN_AGENCY }],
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
      ['BOSS', IN_AGENCY],
      ['ACCOUNTS', IN_AGENCY],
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
      ['BOSS', { requirement: { client: IN_AGENCY } }],
      ['MANAGER', { requirement: { client: { managerId: ME } } }],
      ['TL', { owner: TEAM }],
      ['RECRUITER', { ownerId: ME }],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(submissionScope(as(role))).toEqual(where);
    });
  });

  describe('partnerSubmissionScope (T-2359, D-22359)', () => {
    it.each<[Role, object]>([
      ['BOSS', { requirement: { client: IN_AGENCY } }],
      [
        'MANAGER',
        {
          OR: [
            { requirement: { client: { managerId: ME } } },
            { candidate: { vendor: { ownerId: ME } } },
          ],
        },
      ],
      ['TL', { owner: TEAM }],
      ['RECRUITER', { ownerId: ME }],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(partnerSubmissionScope(as(role))).toEqual(where);
    });

    it('leaves the Manager vendor term out of the plain read and write scopes', () => {
      const clientOnly = { requirement: { client: { managerId: ME } } };
      expect(submissionScope(as('MANAGER'))).toEqual(clientOnly);
      expect(submissionWriteScope(as('MANAGER'))).toEqual(clientOnly);
    });

    it('follows a wider Recruiter record scope like submissionScope', () => {
      const wide = { ...as('RECRUITER'), recordScope: 'AGENCY' as const };
      expect(partnerSubmissionScope(wide)).toEqual(submissionScope(wide));
    });
  });

  describe('stage requests and the onboarding owner (T-2363, D-22363)', () => {
    const tlToConfirm = {
      toStage: 'JOINED',
      submission: {
        requirement: { client: onboardingOwnedClients(as('TL')) },
      },
    };

    it('adds, for a TL, the Joined requests of clients they own onboarding for', () => {
      expect(stageRequestScope(as('TL'))).toEqual({
        OR: [{ submission: submissionScope(as('TL')) }, tlToConfirm],
      });
      expect(stageRequestWriteScope(as('TL'))).toEqual({
        OR: [{ submission: submissionWriteScope(as('TL')) }, tlToConfirm],
      });
      // Bound to the TL's agency and their Manager's clients.
      expect(tlToConfirm.submission.requirement.client).toMatchObject({
        agencyId: '00000000-0000-4000-8000-000000000001',
        managerId: MY_MANAGER,
      });
    });

    it.each<Role>(['BOSS', 'MANAGER', 'RECRUITER', 'ACCOUNTS'])(
      'leaves a %s with the submission scope alone (never a {} inside OR)',
      (role) => {
        expect(stageRequestScope(as(role))).toEqual({
          submission: submissionScope(as(role)),
        });
        expect(stageRequestWriteScope(as(role))).toEqual({
          submission: submissionWriteScope(as(role)),
        });
      },
    );

    it('leaves a TL with no Manager with their own scope', () => {
      expect(stageRequestScope(as('TL', null))).toEqual({
        submission: submissionScope(as('TL', null)),
      });
    });

    it('reads an agency-wide TL with their own scope alone, but still writes the Joined requests they confirm', () => {
      const wide = { ...as('TL'), recordScope: 'AGENCY' as const };
      expect(stageRequestScope(wide)).toEqual({
        submission: submissionScope(wide),
      });
      expect(stageRequestWriteScope(wide)).toEqual({
        OR: [{ submission: submissionWriteScope(wide) }, tlToConfirm],
      });
    });

    it('gives onboardingJoiningScope the same clients, for a TL only', () => {
      expect(onboardingJoiningScope(as('TL'))).toEqual({
        submission: tlToConfirm.submission,
      });
      expect(onboardingJoiningScope(as('MANAGER'))).toEqual(NOTHING);
      expect(onboardingJoiningScope(as('TL', null))).toEqual(NOTHING);
    });
  });

  describe('record scope (T-865)', () => {
    const withScope = (
      role: Role,
      recordScope: 'OWN' | 'TEAM' | 'BRANCH' | 'AGENCY' | null,
      branch: string | null = null,
    ) => ({ ...as(role), recordScope, branch });

    it.each<[Role, 'OWN' | 'TEAM' | 'BRANCH' | 'AGENCY', object]>([
      ['RECRUITER', 'OWN', { ownerId: ME }],
      [
        'RECRUITER',
        'TEAM',
        { owner: { OR: [{ id: ME }, { reportsToId: MY_MANAGER }] } },
      ],
      [
        'RECRUITER',
        'BRANCH',
        {
          owner: {
            OR: [
              { id: ME },
              {
                branch: { equals: 'Pune', mode: 'insensitive' },
                ...IN_AGENCY,
              },
            ],
          },
        },
      ],
      ['RECRUITER', 'AGENCY', {}],
      ['TL', 'OWN', { ownerId: ME }],
      ['TL', 'TEAM', { owner: TEAM }],
      [
        'TL',
        'BRANCH',
        {
          owner: {
            OR: [
              { id: ME },
              {
                branch: { equals: 'Pune', mode: 'insensitive' },
                ...IN_AGENCY,
              },
            ],
          },
        },
      ],
      ['TL', 'AGENCY', {}],
    ])('%s at %s sees submissions %j', (role, scope, where) => {
      expect(submissionScope(withScope(role, scope, 'Pune'))).toEqual(where);
    });

    it('a write scope ignores the configured level: reads widen, writes keep the default', () => {
      for (const scope of ['OWN', 'TEAM', 'BRANCH', 'AGENCY'] as const) {
        expect(
          submissionWriteScope(withScope('RECRUITER', scope, 'Pune')),
        ).toEqual({ ownerId: ME });
        expect(
          candidateWriteScope(withScope('RECRUITER', scope, 'Pune')),
        ).toEqual(candidateScope(withScope('RECRUITER', null)));
        expect(submissionWriteScope(withScope('TL', scope, 'Pune'))).toEqual({
          owner: TEAM,
        });
      }
    });

    it('a write scope equals the read scope for roles with no record scope', () => {
      for (const role of ['BOSS', 'MANAGER', 'ACCOUNTS'] as const) {
        expect(submissionWriteScope(as(role))).toEqual(
          submissionScope(as(role)),
        );
      }
      for (const role of ['BOSS', 'ACCOUNTS'] as const) {
        expect(candidateWriteScope(as(role))).toEqual(candidateScope(as(role)));
      }
    });

    it("a Manager's candidate write scope leaves out the vendor term (T-2338a, D-22338a)", () => {
      expect(candidateWriteScope(as('MANAGER'))).toEqual({
        OR: [
          { ownerId: ME },
          {
            submissions: {
              some: { requirement: { client: { managerId: ME } } },
            },
          },
        ],
      });
      expect(
        JSON.stringify(candidateWriteScope(withScope('MANAGER', 'AGENCY'))),
      ).not.toContain('vendor');
    });

    it('widens candidates to the owners the scope reaches only, never through a submission (CH-10, T-2430)', () => {
      const pune = {
        owner: {
          OR: [
            { id: ME },
            {
              branch: { equals: 'Pune', mode: 'insensitive' },
              ...IN_AGENCY,
            },
          ],
        },
      };
      expect(candidateScope(withScope('RECRUITER', 'BRANCH', 'Pune'))).toEqual(
        pune,
      );
      expect(candidateScope(withScope('TL', 'BRANCH', 'Pune'))).toEqual(pune);
      expect(candidateScope(withScope('RECRUITER', 'OWN'))).toEqual({
        ownerId: ME,
      });
      expect(candidateScope(withScope('TL', 'TEAM'))).toEqual({ owner: TEAM });
      expect(candidateScope(withScope('RECRUITER', 'TEAM'))).toEqual({
        owner: { OR: [{ id: ME }, { reportsToId: MY_MANAGER }] },
      });
    });

    it('binds the agency scope to the agency instead of matching every candidate (CH-10, T-2430)', () => {
      expect(candidateScope(withScope('RECRUITER', 'AGENCY'))).toEqual(
        IN_AGENCY,
      );
      expect(candidateScope(withScope('TL', 'AGENCY'))).toEqual(IN_AGENCY);
    });

    it('a Recruiter or TL never reaches a candidate through a submission (CH-10, T-2430)', () => {
      for (const role of ['RECRUITER', 'TL'] as const) {
        for (const scope of [
          'OWN',
          'TEAM',
          'BRANCH',
          'AGENCY',
          null,
        ] as const) {
          expect(
            JSON.stringify(candidateScope(withScope(role, scope, 'Pune'))),
          ).not.toContain('submissions');
        }
      }
    });

    it('never returns an unbound {} for any role and level', () => {
      for (const role of [
        'BOSS',
        'MANAGER',
        'TL',
        'RECRUITER',
        'ACCOUNTS',
      ] as const) {
        for (const scope of [...RECORD_SCOPES, null]) {
          expect(
            Object.keys(candidateScope(withScope(role, scope, 'Pune'))).length,
          ).toBeGreaterThan(0);
        }
      }
    });

    it('a candidate write scope at the agency level stays own records, never {}', () => {
      expect(
        candidateWriteScope(withScope('RECRUITER', 'AGENCY', 'Pune')),
      ).toEqual({ ownerId: ME });
      expect(candidateWriteScope(withScope('TL', 'AGENCY', 'Pune'))).toEqual({
        owner: TEAM,
      });
    });

    it('binds the branch term to the caller agency, so another agency branch of the same name never matches (CH-10, T-2430)', () => {
      const other = {
        ...withScope('RECRUITER', 'BRANCH', 'Pune'),
        agencyId: 'agency-other',
      };
      const branchTerm = (where: object) =>
        (where as { owner: { OR: { agencyId?: string }[] } }).owner.OR[1];
      expect(branchTerm(candidateScope(other)).agencyId).toBe('agency-other');
      expect(branchTerm(submissionScope(other)).agencyId).toBe('agency-other');
      expect(
        branchTerm(candidateScope(withScope('TL', 'BRANCH', 'Pune'))).agencyId,
      ).toBe(AGENCY);
      // Same agency bound for a branch name with LIKE wildcards: still text, still agency-bound.
      expect(candidateScope(withScope('TL', 'BRANCH', '100%_Pune'))).toEqual({
        owner: {
          OR: [
            { id: ME },
            {
              branch: { equals: '100\\%\\_Pune', mode: 'insensitive' },
              ...IN_AGENCY,
            },
          ],
        },
      });
    });

    it('fails closed to own records without a branch or a reporting line', () => {
      expect(submissionScope(withScope('RECRUITER', 'BRANCH'))).toEqual({
        ownerId: ME,
      });
      expect(
        submissionScope({
          ...withScope('RECRUITER', 'TEAM'),
          reportsToId: null,
        }),
      ).toEqual({ ownerId: ME });
    });

    it('a TL narrowed to OWN no longer sees the team', () => {
      expect(submissionScope(withScope('TL', 'OWN'))).toEqual({ ownerId: ME });
    });

    it('does not change a Manager, Accounts or the Owner, whatever is stored', () => {
      expect(submissionScope(withScope('MANAGER', 'AGENCY'))).toEqual(
        submissionScope(as('MANAGER')),
      );
      expect(submissionScope(withScope('ACCOUNTS', 'AGENCY'))).toEqual(NOTHING);
      expect(effectiveRecordScope(withScope('MANAGER', 'AGENCY'))).toBeNull();
    });

    it('null means the role default', () => {
      expect(effectiveRecordScope(withScope('TL', null))).toBe('TEAM');
      expect(effectiveRecordScope(withScope('RECRUITER', null))).toBe('OWN');
    });
  });

  describe('candidateScope', () => {
    it.each<[Role, object]>([
      ['BOSS', IN_AGENCY],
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
            { vendor: { ownerId: ME } },
          ],
        },
      ],
      ['TL', { owner: TEAM }],
      ['RECRUITER', { ownerId: ME }],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(candidateScope(as(role))).toEqual(where);
    });
  });

  describe('userEditScope', () => {
    it.each<[Role, object]>([
      ['BOSS', IN_AGENCY],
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
      ['BOSS', { submittedBy: IN_AGENCY }],
      ['ACCOUNTS', { submittedBy: IN_AGENCY }],
      ['MANAGER', { submittedBy: TEAM }],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
    ])('%s', (role, where) => {
      expect(expenseScope(as(role))).toEqual(where);
    });
  });

  describe('payslipScope', () => {
    it.each<[Role, object]>([
      ['BOSS', { user: IN_AGENCY }],
      ['ACCOUNTS', { user: IN_AGENCY }],
      ['MANAGER', NOTHING],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
    ])('%s', (role, where) => {
      expect(payslipScope(as(role))).toEqual(where);
    });
  });

  describe('invoiceClientScope (T-501, D-038)', () => {
    it.each<[Role, object]>([
      ['BOSS', IN_AGENCY],
      ['ACCOUNTS', IN_AGENCY],
      ['MANAGER', { managerId: ME }],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
    ])('%s', (role, where) => {
      expect(invoiceClientScope(as(role))).toEqual(where);
    });
  });

  describe('invoiceClientSql (T-519, D-070) is invoiceClientScope in SQL', () => {
    it.each<[Role, string, unknown[]]>([
      ['BOSS', 'c."agencyId" = $1', [AGENCY]],
      ['ACCOUNTS', 'c."agencyId" = $1', [AGENCY]],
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
      ['BOSS', IN_AGENCY],
      ['ACCOUNTS', IN_AGENCY],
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
      expect(announcementScope(as('BOSS'))).toEqual({
        createdBy: IN_AGENCY,
      });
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

  describe('policyAudienceScope', () => {
    it('the Owner tracks everyone', () => {
      expect(policyAudienceScope(as('BOSS'))).toEqual(IN_AGENCY);
    });

    it('a Manager tracks their direct reports and those people’s reports', () => {
      expect(policyAudienceScope(as('MANAGER'))).toEqual({
        OR: [{ reportsToId: ME }, { reportsTo: { reportsToId: ME } }],
      });
    });

    it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s tracks nobody',
      (role) => {
        expect(policyAudienceScope(as(role))).toEqual({ id: { in: [] } });
      },
    );
  });

  describe('dailyFeedbackScope', () => {
    it.each<[Role, object]>([
      ['BOSS', { author: IN_AGENCY }],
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
      ['BOSS', { owner: IN_AGENCY }],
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

  describe('dataLogScope', () => {
    it.each<[Role, object]>([
      ['BOSS', { owner: IN_AGENCY }],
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
      ['TL', { ownerId: ME }],
      ['RECRUITER', NOTHING],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(dataLogScope(as(role))).toEqual(where);
    });
  });

  describe.each([
    ['interviewScope', interviewScope],
    ['joiningScope', joiningScope],
    ['offerLetterScope', offerLetterScope],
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
      [
        'BOSS',
        {
          agencyId: AGENCY,
          role: { in: ['BOSS', 'MANAGER', 'TL', 'RECRUITER'] },
        },
      ],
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
      expect(taskScope(as('BOSS'))).toEqual({ assignee: IN_AGENCY });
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
      expect(meetingScope(as('BOSS'))).toEqual({ organizer: IN_AGENCY });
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

  describe('clientEscalationScope (T-784, D-115)', () => {
    it.each<[Role, object]>([
      ['BOSS', IN_AGENCY],
      ['MANAGER', { managerId: ME }],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, client) => {
      expect(escalationClientScope(as(role))).toEqual(client);
      expect(clientEscalationScope(as(role))).toEqual({ client });
    });
  });

  describe('deploymentClientScope', () => {
    const nothing = { id: { in: [] } };
    it.each<[Role, object]>([
      ['BOSS', IN_AGENCY],
      ['ACCOUNTS', IN_AGENCY],
      ['MANAGER', { managerId: ME }],
      ['TL', nothing],
      ['RECRUITER', nothing],
    ])('%s', (role, client) => {
      expect(deploymentClientScope(as(role))).toEqual(client);
      expect(employeeDeploymentScope(as(role))).toEqual({ client });
    });
  });

  describe('deploymentTimesheetScope', () => {
    it.each<Role>(['BOSS', 'ACCOUNTS', 'MANAGER', 'TL', 'RECRUITER'])(
      '%s follows the deployment scope',
      (role) => {
        expect(deploymentTimesheetScope(as(role))).toEqual({
          deployment: employeeDeploymentScope(as(role)),
        });
      },
    );
  });

  describe('agreementClientScope', () => {
    const nothing = { id: { in: [] } };
    it.each<[Role, object]>([
      ['BOSS', IN_AGENCY],
      ['ACCOUNTS', IN_AGENCY],
      ['MANAGER', { managerId: ME }],
      ['TL', { managerId: MY_MANAGER }],
      ['RECRUITER', nothing],
    ])('%s', (role, client) => {
      expect(agreementClientScope(as(role))).toEqual(client);
      expect(clientAgreementScope(as(role))).toEqual({ client });
    });

    it('gives a TL with no Manager nothing', () => {
      expect(agreementClientScope(as('TL', null))).toEqual(nothing);
    });
  });

  describe('attendancePeopleScope', () => {
    it.each<[Role, object]>([
      ['BOSS', IN_AGENCY],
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

  describe('rewardScope (T-405, D-055)', () => {
    it.each<[Role, object]>([
      ['BOSS', { recipient: IN_AGENCY }],
      ['MANAGER', { recipient: peopleScope(as('MANAGER')) }],
      ['TL', { recipient: TEAM }],
      ['RECRUITER', { recipientId: ME }],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(rewardScope(as(role))).toEqual(where);
    });

    it('a Manager reads rewards of the TLs and recruiters in their chain, and of themselves', () => {
      expect(rewardScope(as('MANAGER'))).toEqual({
        recipient: {
          OR: [
            { id: ME },
            {
              role: { in: ['TL', 'RECRUITER'] },
              OR: [{ reportsToId: ME }, { reportsTo: { reportsToId: ME } }],
            },
          ],
        },
      });
    });
  });

  describe('vendorScope (T-307, D-040)', () => {
    it.each<[Role, object]>([
      ['BOSS', IN_AGENCY],
      ['ACCOUNTS', IN_AGENCY],
      ['MANAGER', { ownerId: ME }],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
    ])('%s', (role, where) => {
      expect(vendorScope(as(role))).toEqual(where);
    });
  });

  describe('incentiveScope (T-783, T-1730: own-only for a Recruiter, all three payout scopes)', () => {
    it('a Recruiter reads only their own incentives', () => {
      expect(incentiveScope(as('RECRUITER'))).toEqual({ recipientId: ME });
    });

    it('the Owner reads the whole agency and Accounts only approved or paid ones', () => {
      expect(incentiveScope(as('BOSS'))).toEqual({ recipient: IN_AGENCY });
      expect(incentiveScope(as('ACCOUNTS'))).toEqual({
        recipient: IN_AGENCY,
        status: { in: ['APPROVED', 'PAID'] },
      });
    });

    it('a Manager and a TL read through peopleScope, never the whole agency', () => {
      for (const role of ['MANAGER', 'TL'] as const) {
        const where = incentiveScope(as(role));
        expect(where).toHaveProperty('recipient');
        expect(where).not.toEqual({ recipient: IN_AGENCY });
      }
    });
  });

  describe('vendorPayoutScope (T-702, D-100)', () => {
    it.each<[Role, object]>([
      ['BOSS', { vendor: IN_AGENCY }],
      ['ACCOUNTS', { vendor: IN_AGENCY }],
      ['MANAGER', { vendor: { ownerId: ME } }],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
    ])('%s', (role, where) => {
      expect(vendorPayoutScope(as(role))).toEqual(where);
    });

    it('the vendor portal sees the payouts of the signed-in vendor only', () => {
      expect(vendorPayoutPortalScope('v-1')).toEqual({ vendorId: 'v-1' });
    });
  });

  describe('vendorBroadcastScope (T-890, D-301)', () => {
    it.each<[Role, object]>([
      ['BOSS', { requirement: { client: IN_AGENCY } }],
      ['MANAGER', { requirement: { client: { managerId: ME } } }],
      ['TL', NOTHING],
      ['RECRUITER', NOTHING],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(vendorBroadcastScope(as(role))).toEqual(where);
    });
  });

  describe('vendorScopeSql (T-707, D-071) is vendorScope in SQL', () => {
    it.each<[Role, string, unknown[]]>([
      ['BOSS', '"agencyId" = $1', [AGENCY]],
      ['ACCOUNTS', '"agencyId" = $1', [AGENCY]],
      ['MANAGER', '"ownerId" = $1', [ME]],
      ['TL', 'FALSE', []],
      ['RECRUITER', 'FALSE', []],
    ])('%s', (role, sql, values) => {
      const where = vendorScopeSql(as(role));
      expect(where.text).toBe(sql);
      expect(where.values).toEqual(values);
    });

    // Both forms are run over the same vendor rows: the same rows must be visible to every role.
    // The evaluators understand only the shapes the builders use today and throw on any other, so
    // a new case in one form forces this test to be revisited.
    type VendorRow = { id: string; ownerId: string; agencyId: string };
    const OTHER = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';
    const rows: VendorRow[] = [
      { id: 'v-mine', ownerId: ME, agencyId: AGENCY },
      { id: 'v-other', ownerId: OTHER, agencyId: AGENCY },
      { id: 'v-boss', ownerId: MY_MANAGER, agencyId: AGENCY },
      // Another agency's vendor: nobody in AGENCY sees it, whatever the role.
      {
        id: 'v-foreign',
        ownerId: 'foreign-owner',
        agencyId: 'foreign-agency',
      },
    ];
    const visibleByPrisma = (where: object): string[] =>
      rows
        .filter((row) => {
          if (Object.keys(where).length === 0) return true;
          if ('agencyId' in where) return row.agencyId === where.agencyId;
          if ('ownerId' in where) return row.ownerId === where.ownerId;
          if ('id' in where) {
            const ids = (where as typeof NOTHING).id.in;
            return (ids as string[]).includes(row.id);
          }
          throw new Error(`Unhandled vendor where ${JSON.stringify(where)}`);
        })
        .map((row) => row.id);
    const visibleBySql = (sql: { text: string; values: unknown[] }): string[] =>
      rows
        .filter((row) => {
          if (sql.text === 'FALSE') return false;
          if (sql.text === '"agencyId" = $1')
            return row.agencyId === sql.values[0];
          if (sql.text === '"ownerId" = $1')
            return row.ownerId === sql.values[0];
          throw new Error(`Unhandled vendor SQL ${sql.text}`);
        })
        .map((row) => row.id);

    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s sees the same vendors through both',
      (role) => {
        expect(visibleBySql(vendorScopeSql(as(role)))).toEqual(
          visibleByPrisma(vendorScope(as(role))),
        );
      },
    );

    it('a Manager sees only their own vendor; Owner and Accounts all three', () => {
      expect(visibleBySql(vendorScopeSql(as('MANAGER')))).toEqual(['v-mine']);
      expect(visibleBySql(vendorScopeSql(as('BOSS')))).toHaveLength(3);
      expect(visibleBySql(vendorScopeSql(as('ACCOUNTS')))).toHaveLength(3);
      expect(visibleBySql(vendorScopeSql(as('TL')))).toEqual([]);
    });
  });

  describe('vendor portal scopes take the vendor id from the session, not a role', () => {
    const VENDOR = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';
    const main = (id: string) => ({ id, userId: 'login', isMain: true });
    const vendor = (id: string) => ({ id, agencyId: AGENCY });

    it('vendorCandidateScope is the vendor id and nothing else', () => {
      expect(vendorCandidateScope(main(VENDOR))).toEqual({ vendorId: VENDOR });
    });

    it('vendorRequirementScope is the requirements shared with that vendor or published to all', () => {
      expect(vendorRequirementScope(vendor(VENDOR))).toEqual({
        AND: [
          { client: { agencyId: AGENCY } },
          {
            OR: [
              { vendorAssignments: { some: { vendorId: VENDOR } } },
              { publishedToVendors: true },
            ],
          },
        ],
      });
    });

    it('a job published to every vendor reaches the vendors of its own agency only (T-822, D-600)', () => {
      expect(
        vendorRequirementScope({ id: VENDOR, agencyId: 'agency-b' }),
      ).toMatchObject({ AND: [{ client: { agencyId: 'agency-b' } }, {}] });
    });

    it('a recruiter seat is limited to what it submitted itself', () => {
      expect(
        vendorCandidateScope({ id: VENDOR, userId: 'seat-1', isMain: false }),
      ).toEqual({ vendorId: VENDOR, submittedByVendorUserId: 'seat-1' });
    });

    it('two vendors never get the same filter', () => {
      const OTHER = '11111111-2222-4333-8444-555555555555';
      expect(vendorCandidateScope(main(VENDOR))).not.toEqual(
        vendorCandidateScope(main(OTHER)),
      );
      expect(vendorRequirementScope(vendor(VENDOR))).not.toEqual(
        vendorRequirementScope(vendor(OTHER)),
      );
    });

    it('is never the Owner-style empty filter that would match every row', () => {
      expect(Object.keys(vendorCandidateScope(main(VENDOR)))).not.toHaveLength(
        0,
      );
      expect(
        Object.keys(vendorRequirementScope(vendor(VENDOR))),
      ).not.toHaveLength(0);
    });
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
    ['offerLetterScope', offerLetterScope],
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
    ['rewardScope', rewardScope],
    ['vendorScope', vendorScope],
    ['vendorScopeSql', vendorScopeSql],
    ['leadScope', leadScope],
    ['dataLogScope', dataLogScope],
    ['payslipScope', payslipScope],
    ['userEditScope', userEditScope],
    ['clientContactScope', clientContactScope],
    ['escalationClientScope', escalationClientScope],
    ['clientEscalationScope', clientEscalationScope],
  ] as const)('%s names the unknown role when it throws', (_name, scope) => {
    const stranger = as('VENDOR' as unknown as Role);
    expect(() => scope(stranger)).toThrow(
      new Error('No data scope for role VENDOR.'),
    );
  });
});
