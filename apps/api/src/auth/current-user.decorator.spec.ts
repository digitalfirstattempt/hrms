import { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import type { SessionUser } from './dto/session-user.response.js';
import { CurrentUser } from './current-user.decorator.js';

const deepa: SessionUser = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'TL',
  reportsToId: null,
};

type ParamFactory = (data: unknown, context: ExecutionContext) => SessionUser;

/** The factory Nest runs for `@CurrentUser()`, read back from the route metadata. */
function currentUserFactory(): ParamFactory {
  class Probe {
    handler(@CurrentUser() _user: SessionUser) {}
  }
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, Probe, 'handler') as
    Record<string, { factory: ParamFactory }> | undefined;
  const entry = Object.values(args ?? {})[0];
  return entry.factory;
}

describe('CurrentUser', () => {
  it('returns the user SessionGuard put on the request', () => {
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user: deepa }) }),
    } as unknown as ExecutionContext;
    expect(currentUserFactory()(undefined, context)).toBe(deepa);
  });
});
