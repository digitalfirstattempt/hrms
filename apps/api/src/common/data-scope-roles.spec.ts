import type { Role } from '@fa/shared';
import {
  agreementClientScope,
  chatMessageScope,
  clientAgreementScope,
  clientOnboardingInviteScope,
  clientOnboardingScope,
  clientWriteScope,
  deploymentClientScope,
  deploymentTimesheetScope,
  employeeDeploymentScope,
  incentiveRuleScope,
  incentiveScope,
  scheduledReportScope,
  supportRequestScope,
  vendorBroadcastScope,
  vendorPayoutScope,
  vendorTicketScope,
} from './data-scope.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const MY_MANAGER = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';
const IN_AGENCY = { agencyId: AGENCY };
const NOTHING = { id: { in: [] } };
const as = (role: Role, reportsToId: string | null = MY_MANAGER) => ({ agencyId: AGENCY, id: ME, role, reportsToId });
const unknown = { ...as('BOSS'), role: 'GHOST' } as never;

type Case = [Role, unknown];

describe('scope builders per role (tenant bound, no role gets more than it should)', () => {
  it.each<Case>([
    ['BOSS', IN_AGENCY],
    ['MANAGER', { ownerId: ME }],
    ['TL', NOTHING],
    ['RECRUITER', NOTHING],
    ['ACCOUNTS', NOTHING],
  ])('scheduledReportScope: %s', (role, where) => {
    expect(scheduledReportScope(as(role))).toEqual(where);
  });

  it.each<Case>([
    ['BOSS', IN_AGENCY],
    ['MANAGER', { managerId: ME }],
    ['TL', { managerId: ME }],
    ['RECRUITER', { managerId: ME }],
    ['ACCOUNTS', { managerId: ME }],
  ])('clientWriteScope: only the Owner writes any client, %s writes only clients they manage', (role, where) => {
    expect(clientWriteScope(as(role))).toEqual(where);
  });

  it.each<Case>([
    ['BOSS', IN_AGENCY],
    ['ACCOUNTS', IN_AGENCY],
    ['MANAGER', { managerId: ME }],
    ['TL', { managerId: MY_MANAGER }],
    ['RECRUITER', NOTHING],
  ])('agreementClientScope: %s (a TL sees their Manager clients, a Recruiter none)', (role, where) => {
    expect(agreementClientScope(as(role))).toEqual(where);
    expect(clientAgreementScope(as(role))).toEqual({ client: where });
  });

  it('a TL with no Manager sees no agreement clients', () => {
    expect(agreementClientScope(as('TL', null))).toEqual(NOTHING);
  });

  it.each<Case>([
    ['BOSS', IN_AGENCY],
    ['ACCOUNTS', IN_AGENCY],
    ['MANAGER', { managerId: ME }],
    ['TL', NOTHING],
    ['RECRUITER', NOTHING],
  ])('deployment scopes follow the client the same way: %s', (role, where) => {
    expect(deploymentClientScope(as(role))).toEqual(where);
    expect(employeeDeploymentScope(as(role))).toEqual({ client: where });
    expect(deploymentTimesheetScope(as(role))).toEqual({ deployment: { client: where } });
  });

  it.each<Case>([
    ['BOSS', IN_AGENCY],
    ['MANAGER', { ...IN_AGENCY, OR: [{ createdById: ME }, { createdBy: { role: 'BOSS' } }] }],
    ['TL', NOTHING],
    ['RECRUITER', NOTHING],
    ['ACCOUNTS', NOTHING],
  ])('incentiveRuleScope: %s (a Manager never reaches another Manager rules)', (role, where) => {
    expect(incentiveRuleScope(as(role))).toEqual(where);
  });

  it('incentiveScope: Owner all, Manager and TL their people, Recruiter own, Accounts only approved or paid', () => {
    expect(incentiveScope(as('BOSS'))).toEqual({ recipient: IN_AGENCY });
    expect(incentiveScope(as('MANAGER'))).toHaveProperty('recipient');
    expect(incentiveScope(as('TL'))).toHaveProperty('recipient');
    expect(incentiveScope(as('RECRUITER'))).toEqual({ recipientId: ME });
    expect(incentiveScope(as('ACCOUNTS'))).toEqual({ recipient: IN_AGENCY, status: { in: ['APPROVED', 'PAID'] } });
  });

  it.each<Case>([
    ['BOSS', { vendor: IN_AGENCY }],
    ['MANAGER', { vendor: { ownerId: ME } }],
    ['ACCOUNTS', { vendor: IN_AGENCY, kind: 'PAYOUT' }],
    ['TL', NOTHING],
    ['RECRUITER', NOTHING],
  ])('vendorTicketScope: %s (Accounts only payout tickets)', (role, where) => {
    expect(vendorTicketScope(as(role))).toEqual(where);
  });

  it.each<Case>([
    ['BOSS', { createdBy: IN_AGENCY }],
    ['MANAGER', { createdById: ME }],
    ['TL', NOTHING],
    ['RECRUITER', NOTHING],
    ['ACCOUNTS', NOTHING],
  ])('clientOnboardingInviteScope: %s', (role, where) => {
    expect(clientOnboardingInviteScope(as(role))).toEqual(where);
  });

  it.each<Case>([
    ['BOSS', { invite: { createdBy: IN_AGENCY } }],
    ['MANAGER', { invite: { createdById: ME } }],
    ['TL', NOTHING],
    ['RECRUITER', NOTHING],
    ['ACCOUNTS', NOTHING],
  ])('clientOnboardingScope follows the link: %s', (role, where) => {
    expect(clientOnboardingScope(as(role))).toEqual(where);
  });

  it.each<Case>([
    ['BOSS', IN_AGENCY],
    ['MANAGER', { ...IN_AGENCY, raisedById: ME }],
    ['ACCOUNTS', { ...IN_AGENCY, raisedById: ME }],
    ['TL', NOTHING],
    ['RECRUITER', NOTHING],
  ])('supportRequestScope: %s (a Manager or Accounts only their own requests)', (role, where) => {
    expect(supportRequestScope(as(role))).toEqual(where);
  });

  it('vendorPayoutScope and vendorBroadcastScope give TL and Recruiter nothing and bind the Owner to the agency', () => {
    for (const role of ['TL', 'RECRUITER'] as const) {
      expect(vendorPayoutScope(as(role))).toEqual(NOTHING);
      expect(vendorBroadcastScope(as(role))).toEqual(NOTHING);
    }
    expect(JSON.stringify(vendorPayoutScope(as('BOSS')))).toContain(AGENCY);
    expect(JSON.stringify(vendorBroadcastScope(as('BOSS')))).toContain(AGENCY);
    expect(JSON.stringify(vendorPayoutScope(as('MANAGER')))).toContain(ME);
  });

  it('chat: the channel is the sender agency, a direct conversation needs both people in the agency and only the two of them', () => {
    expect(chatMessageScope(as('RECRUITER'), null)).toEqual({ recipientId: null, sender: IN_AGENCY });
    expect(chatMessageScope(as('RECRUITER'), 'peer')).toEqual({
      sender: IN_AGENCY,
      recipient: IN_AGENCY,
      OR: [{ senderId: ME, recipientId: 'peer' }, { senderId: 'peer', recipientId: ME }],
    });
  });

  it('every builder refuses a role it has never heard of instead of widening', () => {
    for (const build of [
      scheduledReportScope, deploymentClientScope, incentiveRuleScope, incentiveScope, vendorTicketScope,
      clientOnboardingInviteScope, clientOnboardingScope, supportRequestScope,
    ]) {
      expect(() => build(unknown)).toThrow();
    }
    expect(() => agreementClientScope(unknown)).toThrow();
  });
});
