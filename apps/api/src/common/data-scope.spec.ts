import {
  matchesRow,
  readCandidates,
  readRows,
  recruiterCandidates,
} from './vendor-scope-spec.js';
import { RECORD_SCOPES, type Role, type Stage } from '@fa/shared';
import {
  agreementClientScope,
  chatMessageScope,
  clientDepositScope,
  clientInquiryScope,
  clientOnboardingInviteScope,
  clientOnboardingScope,
  clientProspectScope,
  clientWriteScope,
  incentiveRuleScope,
  interviewWriteScope,
  invoiceDraftScope,
  joiningWriteScope,
  offerLetterWriteScope,
  ownPayslipScope,
  receiptScope,
  recordOwnerFilter,
  reportingAudience,
  savedBuilderReportScope,
  savedReportFilterScope,
  scheduledReportScope,
  supportRequestScope,
  vendorDocRequestPortalScope,
  vendorDocRequestScope,
  vendorRegistrationLinkScope,
  vendorTicketPortalScope,
  vendorTicketScope,
  vendorWideCandidateScope,
  clientAgreementScope,
  announcementScope,
  attendancePeopleScope,
  attendanceScope,
  billableJoiningScope,
  billableSubmissionScope,
  candidateCreditScope,
  candidateScope,
  candidateTotalsScope,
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
  interviewTotalsScope,
  invoiceClientScope,
  invoiceClientSql,
  invoiceScope,
  joiningScope,
  joiningTotalsScope,
  offerLetterScope,
  dataLogScope,
  effectiveRecordScope,
  leadScope,
  leaveScope,
  meetingScope,
  partnerCandidateScope,
  partnerSubmissionScope,
  paymentScope,
  policyAudienceScope,
  payslipScope,
  settlementScope,
  peopleScope,
  reengagementCandidateScope,
  requirementScope,
  rewardScope,
  onboardingJoiningScope,
  stageChangeScope,
  stageChangeTotalsScope,
  stageRequestScope,
  stageRequestWriteScope,
  submissionScope,
  submissionTotalsScope,
  joiningWorkScope,
  submissionMoveScope,
  submissionWriteScope,
  taskScope,
  userEditScope,
  vendorBroadcastScope,
  vendorCandidateScope,
  vendorCandidateScopeSql,
  incentiveScope,
  vendorPayoutPortalScope,
  vendorPayoutScope,
  vendorRequirementScope,
  vendorScope,
  vendorScopeSql,
} from './data-scope.js';
import {
  NOT_JOINED_REQUEST,
  onboardingOwnedClients,
} from '../clients/onboarding-owner.js';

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
/** What a TL or Recruiter reads with `staff` as the reach over staff rows (T-2486a). */
const reads = (staff: object) => readRows(ME, AGENCY, staff);
const readsCandidates = (staff: object, role: Role = 'TL') =>
  (role === 'RECRUITER' ? recruiterCandidates : readCandidates)(
    ME,
    AGENCY,
    staff,
  );
/** What they change: staff rows at the default reach, a vendor's row as they read it (T-2518). */
const writes = reads;
/** The candidate itself: a vendor's only as its owner (T-2486a). */
const writesCandidates = (staff: object) => ({
  OR: [
    { AND: [{ vendorId: null }, staff] },
    { AND: [{ vendorId: { not: null } }, { ownerId: ME }] },
  ],
});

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
      ['TL', reads({ owner: TEAM })],
      ['RECRUITER', reads({ ownerId: ME })],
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
      [
        'TL',
        {
          OR: [
            { ownerId: ME },
            {
              requirement: {
                assignments: { some: { userId: ME } },
                covers: { none: { status: 'ACTIVE', toUserId: ME } },
                client: IN_AGENCY,
              },
            },
          ],
        },
      ],
      [
        'RECRUITER',
        {
          OR: [
            { ownerId: ME },
            {
              requirement: {
                assignments: { some: { userId: ME } },
                covers: { none: { status: 'ACTIVE', toUserId: ME } },
                client: IN_AGENCY,
              },
            },
          ],
        },
      ],
      ['ACCOUNTS', NOTHING],
    ])('%s', (role, where) => {
      expect(partnerSubmissionScope(as(role))).toEqual(where);
    });

    it.each<Role>(['TL', 'RECRUITER'])(
      'is the vendor half of the plain read scope of a %s, never of the staff half (T-2486a)',
      (role) => {
        const [staff, vendor] = submissionScope(as(role)).OR as object[];
        expect(vendor).toEqual({
          AND: [
            { candidate: { vendorId: { not: null } } },
            partnerSubmissionScope(as(role)),
          ],
        });
        expect(JSON.stringify(staff)).not.toContain('assignments');
      },
    );

    it('does not reach a partner row through a TL’s team (T-2486, D-22486)', () => {
      const partner = JSON.stringify(partnerSubmissionScope(as('TL')));
      expect(partner).not.toContain('"owner"');
      expect(partner).not.toContain('reportsToId');
    });

    it.each<Role>(['BOSS', 'MANAGER', 'ACCOUNTS'])(
      'adds no assignment term for %s (T-2483)',
      (role) => {
        expect(JSON.stringify(partnerSubmissionScope(as(role)))).not.toContain(
          'assignments',
        );
      },
    );

    it('leaves the Manager vendor term out of the plain read and write scopes', () => {
      const clientOnly = { requirement: { client: { managerId: ME } } };
      expect(submissionScope(as('MANAGER'))).toEqual(clientOnly);
      expect(submissionWriteScope(as('MANAGER'))).toEqual(clientOnly);
    });

    const NARROW = {
      OR: [
        { ownerId: ME },
        {
          requirement: {
            assignments: { some: { userId: ME } },
            covers: { none: { status: 'ACTIVE', toUserId: ME } },
            client: IN_AGENCY,
          },
        },
      ],
    };

    it.each<[Role, 'AGENCY' | 'BRANCH' | 'TEAM' | 'OWN', string | null]>([
      ['TL', 'AGENCY', null],
      ['RECRUITER', 'AGENCY', null],
      ['TL', 'BRANCH', 'Pune'],
      ['RECRUITER', 'BRANCH', 'Pune'],
      ['RECRUITER', 'BRANCH', null],
      ['TL', 'TEAM', null],
      ['RECRUITER', 'TEAM', null],
      ['TL', 'OWN', null],
      ['RECRUITER', 'OWN', null],
    ])(
      'ignores a %s record scope %s (branch %s): own row or put on the job only (T-2486, D-22486)',
      (role, recordScope, branch) => {
        const wide = { ...as(role), recordScope, branch };
        const partner = partnerSubmissionScope(wide);
        expect(partner).toEqual(NARROW);
        const text = JSON.stringify(partner);
        expect(text).not.toContain('"owner"');
        expect(text).not.toContain('branch');
        expect(text).not.toContain('reportsToId');
        // The only agency term is the one bound to the assigned job; no agency-wide `requirement.client` alone.
        expect(partner.OR).not.toContainEqual({
          requirement: { client: IN_AGENCY },
        });
      },
    );
  });

  describe('stage requests and the onboarding owner (T-2363, D-22363)', () => {
    const tlToConfirm = {
      submission: {
        requirement: { client: onboardingOwnedClients(as('TL')) },
      },
      // Not joined goes to them as well (T-2513, D-22513).
      OR: [{ toStage: 'JOINED' }, NOT_JOINED_REQUEST],
    };

    it('leaves the write scope of the submission itself at the team (T-2513)', () => {
      expect(submissionWriteScope(as('TL'))).toEqual(writes({ owner: TEAM }));
    });

    it('adds, for a TL, the Joined and Not joined requests of clients they own onboarding for', () => {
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

    it('keeps the Joined requests an agency-wide TL confirms, a vendor’s included (T-2486a)', () => {
      const wide = { ...as('TL'), recordScope: 'AGENCY' as const };
      expect(stageRequestScope(wide)).toEqual({
        OR: [{ submission: submissionScope(wide) }, tlToConfirm],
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
      ['RECRUITER', 'AGENCY', { requirement: { client: IN_AGENCY } }],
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
      ['TL', 'AGENCY', { requirement: { client: IN_AGENCY } }],
    ])(
      '%s at %s: staff rows %j, vendor rows narrow, totals unchanged',
      (role, scope, where) => {
        const user = withScope(role, scope, 'Pune');
        expect(submissionScope(user)).toEqual(reads(where));
        expect(submissionTotalsScope(user)).toEqual(where);
        expect(interviewTotalsScope(user)).toEqual({ submission: where });
        expect(joiningTotalsScope(user)).toEqual({ submission: where });
        expect(stageChangeTotalsScope(user)).toEqual({ submission: where });
        const candidates = scope === 'AGENCY' ? IN_AGENCY : where;
        expect(candidateScope(user)).toEqual(readsCandidates(candidates, role));
        expect(reengagementCandidateScope(user)).toEqual(
          readsCandidates(candidates),
        );
        expect(candidateTotalsScope(user)).toEqual(candidates);
      },
    );

    it('a write scope ignores the configured level: reads widen, writes keep the default', () => {
      for (const scope of ['OWN', 'TEAM', 'BRANCH', 'AGENCY'] as const) {
        expect(
          submissionWriteScope(withScope('RECRUITER', scope, 'Pune')),
        ).toEqual(writes({ ownerId: ME }));
        expect(
          candidateWriteScope(withScope('RECRUITER', scope, 'Pune')),
        ).toEqual(writesCandidates({ ownerId: ME }));
        expect(submissionWriteScope(withScope('TL', scope, 'Pune'))).toEqual(
          writes({ owner: TEAM }),
        );
        // The credit of a vendor's own submit keeps the reach from before (T-2338, T-2486a).
        expect(candidateCreditScope(withScope('TL', scope, 'Pune'))).toEqual({
          owner: TEAM,
        });
        expect(
          candidateCreditScope(withScope('RECRUITER', scope, 'Pune')),
        ).toEqual({ ownerId: ME });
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

    it('widens candidates to the owners the scope reaches (CH-10, T-2430)', () => {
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
        readsCandidates(pune, 'RECRUITER'),
      );
      expect(candidateScope(withScope('TL', 'BRANCH', 'Pune'))).toEqual(
        readsCandidates(pune),
      );
      expect(candidateScope(withScope('RECRUITER', 'OWN'))).toEqual(
        readsCandidates({ ownerId: ME }, 'RECRUITER'),
      );
      expect(candidateScope(withScope('TL', 'TEAM'))).toEqual(
        readsCandidates({ owner: TEAM }),
      );
      expect(candidateScope(withScope('RECRUITER', 'TEAM'))).toEqual(
        readsCandidates(
          { owner: { OR: [{ id: ME }, { reportsToId: MY_MANAGER }] } },
          'RECRUITER',
        ),
      );
    });

    it('binds the agency scope to the agency instead of matching every candidate (CH-10, T-2430)', () => {
      expect(candidateScope(withScope('RECRUITER', 'AGENCY'))).toEqual(
        readsCandidates(IN_AGENCY, 'RECRUITER'),
      );
      expect(candidateScope(withScope('TL', 'AGENCY'))).toEqual(
        readsCandidates(IN_AGENCY),
      );
    });

    it('a TL never reaches a staff candidate through a submission, and no one writes or counts one that way (CH-10, T-2430, T-2529)', () => {
      for (const scope of [...RECORD_SCOPES, null]) {
        const tl = withScope('TL', scope, 'Pune');
        const recruiter = withScope('RECRUITER', scope, 'Pune');
        expect(candidateScope(tl).OR).toHaveLength(2);
        for (const where of [
          (candidateScope(tl).OR as object[])[0],
          candidateTotalsScope(tl),
          candidateTotalsScope(recruiter),
          candidateWriteScope(tl),
          candidateWriteScope(recruiter),
          candidateCreditScope(tl),
          candidateCreditScope(recruiter),
        ]) {
          expect(JSON.stringify(where)).not.toContain('submissions');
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
      ).toEqual(writesCandidates({ ownerId: ME }));
      expect(candidateWriteScope(withScope('TL', 'AGENCY', 'Pune'))).toEqual(
        writesCandidates({ owner: TEAM }),
      );
    });

    it('binds the branch term to the caller agency, so another agency branch of the same name never matches (CH-10, T-2430)', () => {
      const other = {
        ...withScope('RECRUITER', 'BRANCH', 'Pune'),
        agencyId: 'agency-other',
      };
      const branchTerm = (where: object) =>
        (where as { owner: { OR: { agencyId?: string }[] } }).owner.OR[1];
      expect(branchTerm(candidateTotalsScope(other)).agencyId).toBe(
        'agency-other',
      );
      expect(branchTerm(submissionTotalsScope(other)).agencyId).toBe(
        'agency-other',
      );
      expect(
        branchTerm(candidateTotalsScope(withScope('TL', 'BRANCH', 'Pune')))
          .agencyId,
      ).toBe(AGENCY);
      // Same agency bound for a branch name with LIKE wildcards: still text, still agency-bound.
      expect(
        candidateTotalsScope(withScope('TL', 'BRANCH', '100%_Pune')),
      ).toEqual({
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
      expect(submissionScope(withScope('RECRUITER', 'BRANCH'))).toEqual(
        reads({ ownerId: ME }),
      );
      expect(
        submissionScope({
          ...withScope('RECRUITER', 'TEAM'),
          reportsToId: null,
        }),
      ).toEqual(reads({ ownerId: ME }));
    });

    it('a TL narrowed to OWN no longer sees the team', () => {
      expect(submissionScope(withScope('TL', 'OWN'))).toEqual(
        reads({ ownerId: ME }),
      );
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

  describe('a vendor’s candidate and the people who still see it (T-2486a, D-22486a)', () => {
    const REC = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
    type Row = {
      vendorId?: string | null;
      ownerId?: string;
      team?: string[];
      /** People on the job only as a cover, and the state of that cover. */
      covering?: string[];
      coverStatus?: string;
      stage?: string;
      joining?: object | null;
      onboardingOwnerId?: string | null;
      agencyId?: string;
      candidateOwnerId?: string;
      archivedAt?: Date | null;
    };
    /** A row of `REC`, who reports to the caller and works in Pune; a vendor's unless said. */
    const row = (over: Row = {}) => {
      const owner = (id: string) => ({
        id,
        reportsToId: ME,
        branch: 'Pune',
        agencyId: AGENCY,
      });
      const ownerId = over.ownerId ?? REC;
      const candidateOwnerId = over.candidateOwnerId ?? REC;
      const candidate = {
        vendorId: over.vendorId === undefined ? 'v1' : over.vendorId,
        vendor: { ownerId: 'vendor-manager' },
        ownerId: candidateOwnerId,
        owner: owner(candidateOwnerId),
        agencyId: AGENCY,
        archivedAt: null,
      };
      const submission = {
        archivedAt: over.archivedAt ?? null,
        ownerId,
        owner: owner(ownerId),
        candidate,
        requirement: {
          archivedAt: null,
          assignments: (over.team ?? []).map((userId) => ({ userId })),
          covers: (over.covering ?? []).map((toUserId) => ({
            status: over.coverStatus ?? 'ACTIVE',
            toUserId,
          })),
          client: {
            agencyId: over.agencyId ?? AGENCY,
            managerId: 'client-manager',
            onboardingOwnerId: over.onboardingOwnerId ?? null,
            onboardingOwner: null,
          },
        },
        stage: over.stage ?? 'SELECTED',
        joining: over.joining === undefined ? { id: 'j' } : over.joining,
      };
      return {
        submission,
        candidate: { ...candidate, submissions: [submission] },
      };
    };
    const LEVELS = [...RECORD_SCOPES, null];
    const readers = (['TL', 'RECRUITER'] as const).flatMap((role) =>
      LEVELS.map((recordScope) => ({
        ...as(role, ME),
        recordScope,
        branch: 'Pune',
      })),
    );

    it.each(readers)(
      'is hidden from a $role at record scope $recordScope who is neither its recruiter nor on the job',
      (user) => {
        for (const over of [{}, { team: ['someone'] }]) {
          const { submission, candidate } = row(over);
          expect(matchesRow(submissionScope(user), submission)).toBe(false);
          expect(matchesRow(submissionWriteScope(user), submission)).toBe(
            false,
          );
          expect(matchesRow(candidateScope(user), candidate)).toBe(false);
          expect(matchesRow(candidateWriteScope(user), candidate)).toBe(false);
        }
      },
    );

    it.each(readers)(
      'is read by a $role at record scope $recordScope put on the job, or who is its recruiter',
      (user) => {
        for (const over of [{ team: [ME] }, { ownerId: ME }]) {
          const { submission, candidate } = row(over);
          expect(matchesRow(submissionScope(user), submission)).toBe(true);
          expect(matchesRow(candidateScope(user), candidate)).toBe(true);
          // They move the row and book its interviews (T-2518); only the candidate's owner edits the candidate itself.
          expect(matchesRow(submissionWriteScope(user), submission)).toBe(true);
          expect(matchesRow(interviewWriteScope(user), { submission })).toBe(
            true,
          );
          expect(matchesRow(candidateWriteScope(user), candidate)).toBe(false);
        }
        const own = row({ ownerId: ME, candidateOwnerId: ME });
        expect(matchesRow(candidateWriteScope(user), own.candidate)).toBe(true);
        expect(matchesRow(submissionWriteScope(user), own.submission)).toBe(
          true,
        );
      },
    );

    it.each(readers)(
      'does not open to a $role at $recordScope through a job of another agency, or its candidate through an archived row',
      (user) => {
        const foreign = row({ team: [ME], agencyId: 'agency-other' });
        expect(matchesRow(submissionScope(user), foreign.submission)).toBe(
          false,
        );
        expect(matchesRow(submissionWriteScope(user), foreign.submission)).toBe(
          false,
        );
        expect(matchesRow(candidateScope(user), foreign.candidate)).toBe(false);
        const gone = row({ team: [ME], archivedAt: new Date() });
        expect(matchesRow(candidateScope(user), gone.candidate)).toBe(false);
      },
    );

    it.each(readers)(
      'a $role at record scope $recordScope on the job only as an active cover does not see or work it',
      (user) => {
        const covering = row({ team: [ME], covering: [ME] });
        for (const scope of [submissionScope, submissionWriteScope]) {
          expect(matchesRow(scope(user), covering.submission)).toBe(false);
        }
        expect(matchesRow(candidateScope(user), covering.candidate)).toBe(
          false,
        );
        // Someone else's cover, or one that is over, changes nothing for a person put on the job.
        for (const over of [
          { covering: ['someone'] },
          { covering: [ME], coverStatus: 'ENDED' },
          { covering: [ME], coverStatus: 'PENDING' },
        ]) {
          const { submission } = row({ team: [ME], ...over });
          expect(matchesRow(submissionScope(user), submission)).toBe(true);
        }
        // Their own row stays theirs while they cover.
        const own = row({ ownerId: ME, team: [ME], covering: [ME] });
        expect(matchesRow(submissionWriteScope(user), own.submission)).toBe(
          true,
        );
      },
    );

    it('a Team Lead who owns the client’s onboarding works its joinings: a joining date and the outcome, no other move', () => {
      const tl = { ...as('TL', ME), reportsToId: 'client-manager' };
      const at = (over: Row) =>
        row({ onboardingOwnerId: ME, ...over }).submission;
      const may = (to: Stage, over: Row = {}) =>
        matchesRow(submissionMoveScope(tl, to), at(over));
      expect(matchesRow(submissionWriteScope(tl), at({}))).toBe(false);
      expect(matchesRow(joiningWorkScope(tl), at({ joining: null }))).toBe(
        true,
      );
      expect(may('JOINED')).toBe(true);
      expect(may('JOINED', { stage: 'DROPPED' })).toBe(true);
      expect(may('DROPPED')).toBe(true);
      expect(may('DROPPED', { stage: 'JOINED' })).toBe(true);
      expect(may('DROPPED', { joining: null })).toBe(false);
      expect(may('DROPPED', { stage: 'DROPPED' })).toBe(false);
      expect(may('JOINED', { stage: 'JOINED' })).toBe(false);
      expect(may('SCREENING')).toBe(false);
      // Another client, and a client of another Manager.
      for (const over of [{ onboardingOwnerId: 'x' }, { agencyId: 'other' }]) {
        expect(may('JOINED', over)).toBe(false);
        expect(matchesRow(joiningWorkScope(tl), at(over))).toBe(false);
      }
    });

    it('joiningWorkScope and submissionMoveScope are the write scope for everyone else', () => {
      const others = [
        ...(['BOSS', 'MANAGER', 'RECRUITER', 'ACCOUNTS'] as const).map((r) =>
          as(r),
        ),
        // A Team Lead with no Manager owns no client's onboarding.
        { ...as('TL'), reportsToId: null },
      ];
      for (const user of others) {
        const write = submissionWriteScope(user);
        expect(joiningWorkScope(user)).toEqual(write);
        expect(submissionMoveScope(user, 'JOINED')).toEqual(write);
        expect(submissionMoveScope(user, 'DROPPED')).toEqual(write);
      }
    });

    it('gives no write on a staff row through the job (T-2518)', () => {
      const { submission } = row({ vendorId: null, team: [ME] });
      for (const recordScope of LEVELS) {
        const user = { ...as('RECRUITER', ME), recordScope, branch: 'Pune' };
        expect(matchesRow(submissionWriteScope(user), submission)).toBe(false);
      }
    });

    it('leaves a staff candidate exactly as it was: by the owner, never through the job', () => {
      const staff = row({ vendorId: null });
      const onJob = row({ vendorId: null, team: [ME] });
      for (const user of readers) {
        const seen = matchesRow(submissionTotalsScope(user), staff.submission);
        expect(matchesRow(submissionScope(user), staff.submission)).toBe(seen);
        expect(matchesRow(submissionScope(user), onJob.submission)).toBe(seen);
        expect(matchesRow(candidateScope(user), staff.candidate)).toBe(
          matchesRow(candidateTotalsScope(user), staff.candidate),
        );
      }
      // A TL's default reach is the team, a Recruiter's their own rows.
      expect(matchesRow(submissionScope(as('TL')), staff.submission)).toBe(
        true,
      );
      expect(
        matchesRow(submissionScope(as('RECRUITER')), staff.submission),
      ).toBe(false);
    });

    it('a Recruiter reads a colleague’s staff candidate through their own live submission, and only reads it (T-2529)', () => {
      for (const recordScope of LEVELS) {
        const user = { ...as('RECRUITER', ME), recordScope, branch: 'Pune' };
        // The colleague is outside every record scope, so only the submission can open the candidate.
        const colleague = {
          owner: {
            id: 'colleague',
            reportsToId: 'x',
            branch: 'Goa',
            agencyId: 'x',
          },
          agencyId: 'x',
        };
        const candidate = (over: Row) => ({
          ...row({ candidateOwnerId: 'colleague', ownerId: ME, ...over })
            .candidate,
          ...colleague,
        });
        const mine = candidate({ vendorId: null });
        expect(matchesRow(candidateScope(user), mine)).toBe(true);
        for (const scope of [
          candidateWriteScope,
          candidateTotalsScope,
          candidateCreditScope,
          reengagementCandidateScope,
        ]) {
          expect(matchesRow(scope(user), mine)).toBe(false);
        }
        // A dropped submission is still theirs; an archived one, or someone else's (on the job or not), opens nothing.
        expect(
          matchesRow(
            candidateScope(user),
            candidate({ vendorId: null, stage: 'DROPPED' }),
          ),
        ).toBe(true);
        for (const over of [
          { archivedAt: new Date() },
          { ownerId: REC },
          { ownerId: REC, team: [ME] },
        ]) {
          expect(
            matchesRow(
              candidateScope(user),
              candidate({ vendorId: null, ...over }),
            ),
          ).toBe(false);
        }
        const none = { ...mine, submissions: [] };
        expect(matchesRow(candidateScope(user), none)).toBe(false);
        // A Team Lead with the same submission does not read the candidate.
        expect(matchesRow(candidateScope({ ...user, role: 'TL' }), mine)).toBe(
          false,
        );
      }
    });

    it.each(['BOSS', 'MANAGER', 'ACCOUNTS'] as const)(
      'the re-engagement scope of %s equals the read scope (T-2529)',
      (role) => {
        expect(reengagementCandidateScope(as(role))).toEqual(
          candidateScope(as(role)),
        );
      },
    );

    it('stays with the Owner, the client’s Manager and, for the candidate, the vendor’s Manager', () => {
      const { submission, candidate } = row();
      const manager = (id: string) => ({ ...as('MANAGER'), id });
      expect(matchesRow(submissionScope(as('BOSS')), submission)).toBe(true);
      expect(matchesRow(candidateScope(as('BOSS')), candidate)).toBe(true);
      expect(
        matchesRow(submissionScope(manager('client-manager')), submission),
      ).toBe(true);
      expect(
        matchesRow(candidateScope(manager('client-manager')), candidate),
      ).toBe(true);
      expect(
        matchesRow(candidateScope(manager('vendor-manager')), candidate),
      ).toBe(true);
      expect(matchesRow(submissionScope(as('MANAGER')), submission)).toBe(
        false,
      );
    });

    it.each(['BOSS', 'MANAGER', 'ACCOUNTS'] as const)(
      'the totals scopes of %s equal the read scopes',
      (role) => {
        expect(submissionTotalsScope(as(role))).toEqual(
          submissionScope(as(role)),
        );
        expect(candidateTotalsScope(as(role))).toEqual(
          candidateScope(as(role)),
        );
        expect(joiningTotalsScope(as(role))).toEqual(joiningScope(as(role)));
        expect(interviewTotalsScope(as(role))).toEqual(
          interviewScope(as(role)),
        );
        expect(stageChangeTotalsScope(as(role))).toEqual(
          stageChangeScope(as(role)),
        );
      },
    );

    it('never puts an empty {} inside OR, at any role and level', () => {
      const empty = (where: unknown): boolean =>
        where !== null &&
        typeof where === 'object' &&
        Object.entries(where).some(([key, value]) =>
          key === 'OR'
            ? (value as object[]).some(
                (term) => Object.keys(term).length === 0 || empty(term),
              )
            : empty(value),
        );
      for (const user of [
        ...readers,
        ...readers.map((u) => ({ ...u, branch: null })),
      ]) {
        for (const scope of [
          submissionScope,
          submissionWriteScope,
          candidateScope,
          reengagementCandidateScope,
          candidateWriteScope,
          stageRequestScope,
          stageRequestWriteScope,
        ]) {
          expect(empty(scope(user))).toBe(false);
        }
      }
    });
  });

  describe('partnerCandidateScope (T-2543, D-22543)', () => {
    const vendorRow = (over: object = {}) => ({
      agencyId: AGENCY,
      vendorId: 'v1',
      vendor: { ownerId: 'vendor-manager' },
      ownerId: 'someone',
      owner: { id: 'someone', reportsToId: ME, branch: 'Pune' },
      vendorRecruiterId: null as string | null,
      ...over,
    });
    const reads = (role: Role, over: object = {}, caller: object = {}) =>
      matchesRow(
        partnerCandidateScope({ ...as(role), ...caller }),
        vendorRow(over),
      );

    it('gives the Owner every vendor candidate of the agency, and no staff one', () => {
      expect(reads('BOSS')).toBe(true);
      expect(reads('BOSS', { vendorId: null })).toBe(false);
      expect(reads('BOSS', { agencyId: 'other' })).toBe(false);
    });

    it('gives a Manager those of their own vendors only', () => {
      expect(reads('MANAGER', { vendor: { ownerId: ME } })).toBe(true);
      expect(reads('MANAGER')).toBe(false);
      expect(
        reads('MANAGER', { vendor: { ownerId: ME }, agencyId: 'other' }),
      ).toBe(false);
    });

    it.each<Role>(['MANAGER', 'TL', 'RECRUITER'])(
      'gives a %s the ones they own or are credited for',
      (role) => {
        expect(reads(role, { ownerId: ME })).toBe(true);
        expect(reads(role, { vendorRecruiterId: ME })).toBe(true);
        expect(reads(role, { vendorRecruiterId: ME, vendorId: null })).toBe(
          false,
        );
      },
    );

    it.each<Role>(['TL', 'RECRUITER'])(
      'gives a %s none of a report’s or colleague’s, whatever their record scope or vendor',
      (role) => {
        for (const recordScope of ['TEAM', 'BRANCH', 'AGENCY']) {
          expect(reads(role, {}, { recordScope, branch: 'Pune' })).toBe(false);
        }
        expect(reads(role, { vendor: { ownerId: ME } })).toBe(false);
      },
    );

    it('gives Accounts nothing', () => {
      expect(partnerCandidateScope(as('ACCOUNTS'))).toEqual(NOTHING);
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
      ['TL', readsCandidates({ owner: TEAM })],
      ['RECRUITER', readsCandidates({ ownerId: ME }, 'RECRUITER')],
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

  describe('settlementScope (D-22508b)', () => {
    it.each(['BOSS', 'ACCOUNTS'] as const)(
      '%s reads the settlements of their agency',
      (role) => {
        expect(settlementScope(as(role))).toEqual({ user: IN_AGENCY });
      },
    );

    it.each(['MANAGER', 'TL', 'RECRUITER'] as const)(
      '%s reads none',
      (role) => {
        expect(settlementScope(as(role))).toEqual({ id: { in: [] } });
      },
    );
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
            { createdBy: { role: 'BOSS', ...IN_AGENCY } },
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

    it('vendorCandidateScopeSql has the same cases in SQL (T-2375d)', () => {
      const wide = vendorCandidateScopeSql(main(VENDOR));
      expect(wide.text).toBe('c."vendorId" = $1');
      expect(wide.values).toEqual(
        Object.values(vendorCandidateScope(main(VENDOR))),
      );
      const seat = { id: VENDOR, userId: 'seat-1', isMain: false };
      const own = vendorCandidateScopeSql(seat);
      expect(own.text).toBe(
        'c."vendorId" = $1 AND c."submittedByVendorUserId" = $2',
      );
      expect(own.values).toEqual(Object.values(vendorCandidateScope(seat)));
    });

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
    ['reengagementCandidateScope', reengagementCandidateScope],
    ['submissionTotalsScope', submissionTotalsScope],
    ['candidateTotalsScope', candidateTotalsScope],
    ['candidateCreditScope', candidateCreditScope],
    ['submissionWriteScope', submissionWriteScope],
    ['candidateWriteScope', candidateWriteScope],
    ['interviewTotalsScope', interviewTotalsScope],
    ['joiningTotalsScope', joiningTotalsScope],
    ['stageChangeTotalsScope', stageChangeTotalsScope],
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
    ['settlementScope', settlementScope],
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

describe('data scope: tenant binding and the builders without a table (r2-04)', () => {
  const ROLE_LIST = ['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const;
  const withScope = (
    role: Role,
    recordScope: 'OWN' | 'TEAM' | 'BRANCH' | 'AGENCY' | null,
    branch: string | null = null,
  ) => ({ ...as(role), recordScope, branch });

  describe('an agency-wide TL or Recruiter stays inside their agency (D-600)', () => {
    it.each(['TL', 'RECRUITER'] as const)(
      '%s at record scope AGENCY reads the submissions of their agency, never every agency',
      (role) => {
        const rows = reads({ requirement: { client: IN_AGENCY } });
        expect(submissionScope(withScope(role, 'AGENCY'))).toEqual(rows);
        // and so does everything that follows the submission
        const want = { submission: rows };
        expect(interviewScope(withScope(role, 'AGENCY'))).toEqual(want);
        expect(joiningScope(withScope(role, 'AGENCY'))).toEqual(want);
        expect(offerLetterScope(withScope(role, 'AGENCY'))).toEqual(want);
        expect(stageChangeScope(withScope(role, 'AGENCY'))).toEqual(want);
      },
    );

    it('submissionScope is never an unbound {} for any role and level', () => {
      for (const role of ROLE_LIST) {
        for (const scope of [...RECORD_SCOPES, null]) {
          expect(
            Object.keys(submissionScope(withScope(role, scope, 'Pune'))).length,
          ).toBeGreaterThan(0);
        }
      }
    });

    it('a write scope at the agency level is still the default reach, not the agency', () => {
      expect(submissionWriteScope(withScope('RECRUITER', 'AGENCY'))).toEqual(
        writes({ ownerId: ME }),
      );
      expect(submissionWriteScope(withScope('TL', 'AGENCY'))).toEqual(
        writes({ owner: TEAM }),
      );
    });
  });

  describe('announcementScope reads the Owner of the caller agency only (D-600)', () => {
    it.each(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const)(
      '%s does not read the posts of another agency Owner',
      (role) => {
        const where = announcementScope({ ...as(role), agencyId: 'agency-b' });
        expect(where).toMatchObject({
          OR: expect.arrayContaining([
            { createdBy: { role: 'BOSS', agencyId: 'agency-b' } },
          ]) as unknown,
        });
        expect(JSON.stringify(where)).not.toContain(AGENCY);
      },
    );
  });

  describe('recordOwnerFilter and effectiveRecordScope', () => {
    const tl = (
      recordScope: Parameters<typeof withScope>[1],
      branch: string | null = null,
    ) => withScope('TL', recordScope, branch);

    it('OWN is the caller alone, and so is a role with no record scope', () => {
      expect(recordOwnerFilter(tl('OWN'))).toEqual({ id: ME });
      for (const role of ['BOSS', 'MANAGER', 'ACCOUNTS'] as const) {
        expect(effectiveRecordScope(withScope(role, 'AGENCY'))).toBeNull();
        expect(recordOwnerFilter(withScope(role, 'AGENCY'))).toEqual({
          id: ME,
        });
      }
    });

    it('AGENCY has no owner filter at all', () => {
      expect(recordOwnerFilter(tl('AGENCY'))).toBeNull();
    });

    it('a null level is the role default: a TL their team, a Recruiter their own records', () => {
      expect(effectiveRecordScope(withScope('TL', null))).toBe('TEAM');
      expect(effectiveRecordScope(withScope('RECRUITER', null))).toBe('OWN');
      expect(recordOwnerFilter(withScope('TL', null))).toEqual(TEAM);
      expect(recordOwnerFilter(withScope('RECRUITER', null))).toEqual({
        id: ME,
      });
    });

    it('BRANCH is the caller plus the same branch of the same agency, escaping LIKE characters', () => {
      expect(recordOwnerFilter(tl('BRANCH', 'Pune'))).toEqual({
        OR: [
          { id: ME },
          {
            branch: { equals: 'Pune', mode: 'insensitive' },
            agencyId: AGENCY,
          },
        ],
      });
      expect(recordOwnerFilter(tl('BRANCH', 'A_B%\\C'))).toEqual({
        OR: [
          { id: ME },
          {
            branch: { equals: 'A\\_B\\%\\\\C', mode: 'insensitive' },
            agencyId: AGENCY,
          },
        ],
      });
    });

    it('BRANCH without a branch fails closed to the caller', () => {
      expect(recordOwnerFilter(tl('BRANCH', null))).toEqual({ id: ME });
      expect(recordOwnerFilter(tl('BRANCH', ''))).toEqual({ id: ME });
    });

    it('TEAM is the TL and their direct reports, or the Recruiter and the people who share their TL', () => {
      expect(recordOwnerFilter(tl('TEAM'))).toEqual(TEAM);
      expect(recordOwnerFilter(withScope('RECRUITER', 'TEAM'))).toEqual({
        OR: [{ id: ME }, { reportsToId: MY_MANAGER }],
      });
    });

    it('a Recruiter with no TL, at TEAM, fails closed to themselves', () => {
      expect(
        recordOwnerFilter({
          ...withScope('RECRUITER', 'TEAM'),
          reportsToId: null,
        }),
      ).toEqual({ id: ME });
    });

    it('an unknown level throws instead of widening', () => {
      const odd = { ...as('TL'), recordScope: 'GLOBAL' as never };
      expect(() => recordOwnerFilter(odd)).toThrow(
        new Error('No record scope GLOBAL.'),
      );
      expect(() => candidateScope(odd)).toThrow('No record scope GLOBAL.');
    });
  });

  describe('attendancePeopleScope', () => {
    it('the Owner is bound to their agency, so another agency is excluded', () => {
      expect(
        attendancePeopleScope({ ...as('BOSS'), agencyId: 'agency-b' }),
      ).toEqual({
        agencyId: 'agency-b',
      });
    });

    it('a Manager reaches themselves, direct reports and their reports, not a peer', () => {
      const where = attendancePeopleScope(as('MANAGER'));
      expect(where).toEqual({
        OR: [
          { id: ME },
          { reportsToId: ME },
          { reportsTo: { reportsToId: ME } },
        ],
      });
      // a peer shares the Manager's own manager: that id is never a term
      expect(JSON.stringify(where)).not.toContain(MY_MANAGER);
    });

    it('Accounts and a Recruiter see only themselves, with no agency term', () => {
      for (const role of ['ACCOUNTS', 'RECRUITER'] as const) {
        const where = attendancePeopleScope(as(role));
        expect(where).toEqual({ id: ME });
        expect(JSON.stringify(where)).not.toContain('agencyId');
      }
    });

    it('an unknown role throws through the attendance and leave wrappers too', () => {
      const stranger = as('INTERN' as unknown as Role);
      expect(() => attendancePeopleScope(stranger)).toThrow(
        new Error('No data scope for role INTERN.'),
      );
      expect(() => attendanceScope(stranger)).toThrow('INTERN');
      expect(() => leaveScope(stranger)).toThrow('INTERN');
    });
  });

  describe('write scopes of interviews, joinings and offer letters (T-865, T-1504)', () => {
    it.each([
      ['interviewWriteScope', interviewWriteScope],
      ['joiningWriteScope', joiningWriteScope],
      ['offerLetterWriteScope', offerLetterWriteScope],
    ] as const)(
      '%s follows the write scope of the submission',
      (_name, scope) => {
        for (const level of RECORD_SCOPES) {
          expect(scope(withScope('RECRUITER', level, 'Pune'))).toEqual({
            submission: writes({ ownerId: ME }),
          });
          expect(scope(withScope('TL', level, 'Pune'))).toEqual({
            submission: writes({ owner: TEAM }),
          });
        }
        expect(scope(as('BOSS'))).toEqual({
          submission: { requirement: { client: IN_AGENCY } },
        });
        expect(scope(as('MANAGER'))).toEqual({
          submission: { requirement: { client: { managerId: ME } } },
        });
        expect(scope(as('ACCOUNTS'))).toEqual({ submission: NOTHING });
      },
    );
  });

  describe('clientWriteScope (T-864, D-661)', () => {
    it('is the agency for the Owner and only the clients they manage for everyone else', () => {
      expect(clientWriteScope(as('BOSS'))).toEqual(IN_AGENCY);
      for (const role of ['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        expect(clientWriteScope(as(role))).toEqual({ managerId: ME });
      }
    });
  });

  describe('ownPayslipScope (T-508)', () => {
    it.each(ROLE_LIST)('%s reads only their own payslips', (role) => {
      expect(ownPayslipScope(as(role))).toEqual({ userId: ME });
    });
  });

  describe('invoice drafts, deposits and receipts follow invoiceClientScope', () => {
    it.each([
      ['invoiceDraftScope', invoiceDraftScope],
      ['clientDepositScope', clientDepositScope],
      ['receiptScope', receiptScope],
    ] as const)('%s', (_name, scope) => {
      expect(scope(as('BOSS'))).toEqual({ client: IN_AGENCY });
      expect(scope(as('ACCOUNTS'))).toEqual({ client: IN_AGENCY });
      expect(scope(as('MANAGER'))).toEqual({ client: { managerId: ME } });
      expect(scope(as('TL'))).toEqual({ client: NOTHING });
      expect(scope(as('RECRUITER'))).toEqual({ client: NOTHING });
    });
  });

  describe('chatMessageScope (T-812, D-149)', () => {
    const PEER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';

    it('the company channel is the messages of the caller agency with no recipient', () => {
      for (const role of ROLE_LIST) {
        expect(chatMessageScope(as(role), null)).toEqual({
          recipientId: null,
          sender: IN_AGENCY,
        });
      }
    });

    it('a direct conversation is the two people, both in the agency, even for the Owner', () => {
      for (const role of ROLE_LIST) {
        expect(chatMessageScope(as(role), PEER)).toEqual({
          sender: IN_AGENCY,
          recipient: IN_AGENCY,
          OR: [
            { senderId: ME, recipientId: PEER },
            { senderId: PEER, recipientId: ME },
          ],
        });
      }
    });
  });

  describe('reportingAudience (T-804)', () => {
    const below = [{ reportsToId: ME }, { reportsTo: { reportsToId: ME } }];

    it('the Owner reaches three levels down, everyone else two', () => {
      expect(reportingAudience(as('BOSS'))).toEqual({
        OR: [...below, { reportsTo: { reportsTo: { reportsToId: ME } } }],
      });
      for (const role of ['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        expect(reportingAudience(as(role))).toEqual({ OR: below });
      }
    });
  });

  describe('incentiveRuleScope (T-783, D-119)', () => {
    it('the Owner the agency, a Manager the Owner rules and their own, others none', () => {
      expect(incentiveRuleScope(as('BOSS'))).toEqual(IN_AGENCY);
      expect(incentiveRuleScope(as('MANAGER'))).toEqual({
        agencyId: AGENCY,
        OR: [{ createdById: ME }, { createdBy: { role: 'BOSS' } }],
      });
      for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        expect(incentiveRuleScope(as(role))).toEqual(NOTHING);
      }
    });
  });

  describe('vendor tickets and document requests (T-877, D-333)', () => {
    const VENDOR = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';

    it('vendorTicketScope by role', () => {
      expect(vendorTicketScope(as('BOSS'))).toEqual({ vendor: IN_AGENCY });
      expect(vendorTicketScope(as('MANAGER'))).toEqual({
        vendor: { ownerId: ME },
      });
      expect(vendorTicketScope(as('ACCOUNTS'))).toEqual({
        vendor: IN_AGENCY,
        kind: 'PAYOUT',
      });
      expect(vendorTicketScope(as('TL'))).toEqual(NOTHING);
      expect(vendorTicketScope(as('RECRUITER'))).toEqual(NOTHING);
    });

    it('vendorDocRequestScope follows the vendor scope of the role', () => {
      for (const role of ROLE_LIST) {
        expect(vendorDocRequestScope(as(role))).toEqual({
          vendor: vendorScope(as(role)),
        });
      }
      expect(vendorDocRequestScope(as('MANAGER'))).toEqual({
        vendor: { ownerId: ME },
      });
    });

    it('the portal scopes and the vendor-wide candidate scope are the vendor id from the session', () => {
      expect(vendorTicketPortalScope(VENDOR)).toEqual({ vendorId: VENDOR });
      expect(vendorDocRequestPortalScope(VENDOR)).toEqual({ vendorId: VENDOR });
      expect(vendorWideCandidateScope(VENDOR)).toEqual({ vendorId: VENDOR });
      expect(vendorTicketPortalScope(VENDOR)).not.toEqual(
        vendorTicketPortalScope('another-vendor'),
      );
    });
  });

  describe('onboarding links, registration links and client onboarding submissions', () => {
    it('clientOnboardingInviteScope: the Owner the agency, a Manager the links they issued, others none', () => {
      expect(clientOnboardingInviteScope(as('BOSS'))).toEqual({
        createdBy: IN_AGENCY,
      });
      expect(clientOnboardingInviteScope(as('MANAGER'))).toEqual({
        createdById: ME,
      });
      for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        expect(clientOnboardingInviteScope(as(role))).toEqual(NOTHING);
      }
    });

    it('clientOnboardingScope follows the invite for the Owner and a Manager, nobody else', () => {
      for (const role of ['BOSS', 'MANAGER'] as const) {
        expect(clientOnboardingScope(as(role))).toEqual({
          invite: clientOnboardingInviteScope(as(role)),
        });
      }
      for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        expect(clientOnboardingScope(as(role))).toEqual(NOTHING);
      }
    });

    it('vendorRegistrationLinkScope: the Owner the agency, a Manager issued or named, others none', () => {
      expect(vendorRegistrationLinkScope(as('BOSS'))).toEqual(IN_AGENCY);
      expect(vendorRegistrationLinkScope(as('MANAGER'))).toEqual({
        agencyId: AGENCY,
        OR: [{ createdById: ME }, { ownerId: ME }],
      });
      for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        expect(vendorRegistrationLinkScope(as(role))).toEqual(NOTHING);
      }
    });
  });

  describe('prospects, inquiries and support requests (T-1641, T-828)', () => {
    const chain = {
      OR: [{ id: ME }, { reportsToId: ME }, { reportsTo: { reportsToId: ME } }],
    };

    it('clientProspectScope', () => {
      expect(clientProspectScope(as('BOSS'))).toEqual(IN_AGENCY);
      expect(clientProspectScope(as('MANAGER'))).toEqual({
        agencyId: AGENCY,
        owner: chain,
      });
      for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        expect(clientProspectScope(as(role))).toEqual({
          agencyId: AGENCY,
          ownerId: ME,
        });
      }
    });

    it('clientInquiryScope', () => {
      expect(clientInquiryScope(as('BOSS'))).toEqual(IN_AGENCY);
      expect(clientInquiryScope(as('MANAGER'))).toEqual({
        agencyId: AGENCY,
        assignee: chain,
      });
      for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        expect(clientInquiryScope(as(role))).toEqual({
          agencyId: AGENCY,
          assigneeId: ME,
        });
      }
    });

    it('supportRequestScope', () => {
      expect(supportRequestScope(as('BOSS'))).toEqual(IN_AGENCY);
      for (const role of ['MANAGER', 'ACCOUNTS'] as const) {
        expect(supportRequestScope(as(role))).toEqual({
          agencyId: AGENCY,
          raisedById: ME,
        });
      }
      expect(supportRequestScope(as('TL'))).toEqual(NOTHING);
      expect(supportRequestScope(as('RECRUITER'))).toEqual(NOTHING);
    });
  });

  describe('scheduled and saved reports (T-811, T-1909, T-2300)', () => {
    it('scheduledReportScope: the Owner the agency, a Manager their own, others none', () => {
      expect(scheduledReportScope(as('BOSS'))).toEqual(IN_AGENCY);
      expect(scheduledReportScope(as('MANAGER'))).toEqual({ ownerId: ME });
      for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        expect(scheduledReportScope(as(role))).toEqual(NOTHING);
      }
    });

    it.each(ROLE_LIST)(
      'saved filters and builder reports are private to %s in their agency',
      (role) => {
        expect(savedReportFilterScope(as(role))).toEqual({
          ownerId: ME,
          agencyId: AGENCY,
        });
        expect(savedBuilderReportScope(as(role))).toEqual({
          ownerId: ME,
          agencyId: AGENCY,
        });
      },
    );
  });

  it.each([
    [
      'clientWriteScope',
      (u: ReturnType<typeof as>) => clientWriteScope(u),
      false,
    ],
    ['incentiveRuleScope', incentiveRuleScope, true],
    ['vendorTicketScope', vendorTicketScope, true],
    ['vendorDocRequestScope', vendorDocRequestScope, true],
    ['clientOnboardingInviteScope', clientOnboardingInviteScope, true],
    ['clientOnboardingScope', clientOnboardingScope, true],
    ['vendorRegistrationLinkScope', vendorRegistrationLinkScope, true],
    ['clientProspectScope', clientProspectScope, true],
    ['clientInquiryScope', clientInquiryScope, true],
    ['supportRequestScope', supportRequestScope, true],
    ['scheduledReportScope', scheduledReportScope, true],
    ['invoiceDraftScope', invoiceDraftScope, true],
    ['clientDepositScope', clientDepositScope, true],
    ['receiptScope', receiptScope, true],
    ['policyAudienceScope', policyAudienceScope, true],
    ['incentiveScope', incentiveScope, true],
    ['vendorPayoutScope', vendorPayoutScope, true],
    ['vendorBroadcastScope', vendorBroadcastScope, true],
  ] as const)('%s fails closed for an unknown role', (_name, scope, throws) => {
    const stranger = as('INTERN' as unknown as Role);
    if (throws) {
      expect(() => scope(stranger)).toThrow(
        new Error('No data scope for role INTERN.'),
      );
    } else {
      // clientWriteScope has no role switch: a stranger can only ever match the clients they manage
      expect(scope(stranger)).toEqual({ managerId: ME });
    }
  });
});

describe('data scope: unknown role in the last three switches (r2-04)', () => {
  it.each([
    ['agreementClientScope', agreementClientScope],
    ['deploymentClientScope', deploymentClientScope],
    ['partnerSubmissionScope', partnerSubmissionScope],
  ] as const)('%s fails closed for an unknown role', (_name, scope) => {
    const stranger = as('INTERN' as unknown as Role);
    expect(() => scope(stranger)).toThrow(
      new Error('No data scope for role INTERN.'),
    );
  });
});
