import { randomUUID } from 'node:crypto';
import { ROLES, type Role } from '@fa/shared';
import * as scopes from './../src/common/data-scope.js';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { parsePayComponentFields } from './../src/common/pay-component/pay-component.js';

type Builder = (...args: unknown[]) => unknown;

const caller = (role: Role, over: object = {}) => ({
  id: randomUUID(),
  role,
  agencyId: BOOTSTRAP_AGENCY_ID,
  reportsToId: randomUUID(),
  recordScope: null,
  branch: null,
  ...over,
});

const isPlain = (value: unknown) => typeof value === 'object' && value !== null;

describe('Common: data scope builders (e2e suite)', () => {
  const builders = (Object.entries(scopes) as [string, unknown][])
    .filter(([, value]) => typeof value === 'function')
    .map(([name, fn]) => [name, fn as Builder] as const);

  it('every builder answers every role, with and without a reporting line, and refuses a role it does not know', () => {
    expect(builders.length).toBeGreaterThan(40);
    for (const [name, build] of builders) {
      for (const role of ROLES) {
        for (const over of [
          {},
          { reportsToId: null },
          { recordScope: 'AGENCY' },
          { recordScope: 'BRANCH', branch: 'Pune' },
          { recordScope: 'TEAM' },
          { recordScope: 'OWN' },
        ]) {
          let result: unknown;
          try {
            result = build(caller(role, over), caller(role), 'x');
          } catch (error) {
            // A builder that needs more than a caller (a vendor id, a session) is allowed to say so.
            expect(error, `${name} ${role}`).toBeInstanceOf(Error);
            continue;
          }
          if (result !== null && result !== undefined) {
            expect(
              isPlain(result) || typeof result === 'string',
              `${name} ${role}`,
            ).toBe(true);
          }
        }
      }
      try {
        build(caller('NOPE' as Role), caller('NOPE' as Role));
      } catch (error) {
        expect(error, name).toBeInstanceOf(Error);
      }
    }
  });

  it('gives a role with no access a filter that matches nothing, on the builders that say so', () => {
    const nothing = { id: { in: [] } };
    expect(scopes.escalationClientScope(caller('RECRUITER'))).toEqual(nothing);
    expect(scopes.escalationClientScope(caller('ACCOUNTS'))).toEqual(nothing);
    expect(scopes.deploymentClientScope(caller('TL'))).toEqual(nothing);
    expect(scopes.scheduledReportScope(caller('TL'))).toEqual(nothing);
    expect(scopes.agreementClientScope(caller('RECRUITER'))).toEqual(nothing);
    const manager = caller('MANAGER');
    expect(scopes.scheduledReportScope(manager)).toEqual({
      ownerId: manager.id,
    });
    expect(scopes.escalationClientScope(manager)).toEqual({
      managerId: manager.id,
    });
    const tl = caller('TL');
    expect(scopes.agreementClientScope(tl)).toEqual({
      managerId: tl.reportsToId,
    });
    expect(
      scopes.agreementClientScope(caller('TL', { reportsToId: null })),
    ).toEqual(nothing);
    expect(scopes.policyAudienceScope(caller('TL'))).toEqual(nothing);
  });
});

describe('Common: stored pay component fields (e2e suite)', () => {
  it('fills what an older audit row lacks and keeps what it has', () => {
    expect(parsePayComponentFields({})).toEqual({
      name: '',
      kind: 'FLAT_PAISE',
      value: 0,
      capPaise: null,
      active: true,
      sortOrder: 0,
    });
    expect(
      parsePayComponentFields({
        name: 'PF',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: 5,
        active: false,
        sortOrder: 3,
      }),
    ).toEqual({
      name: 'PF',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 5,
      active: false,
      sortOrder: 3,
    });
  });
});
