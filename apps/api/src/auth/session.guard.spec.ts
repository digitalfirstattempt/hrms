import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthService } from './auth.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { Public } from './public.decorator.js';
import { SessionGuard } from './session.guard.js';

const deepa: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

class Probe {
  guarded() {}

  @Public()
  open() {}
}

@Public()
class PublicProbe {
  inherited() {}
}

type FakeRequest = { cookies?: Record<string, unknown>; user?: SessionUser };

function contextFor(
  handler: () => void,
  cls: object,
  request: FakeRequest,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('SessionGuard', () => {
  let userFromToken: ReturnType<typeof vi.fn>;
  let guard: SessionGuard;
  const probe = Probe.prototype;

  beforeEach(() => {
    userFromToken = vi.fn();
    const auth = { userFromToken } as unknown as AuthService;
    guard = new SessionGuard(new Reflector(), auth);
  });

  it('lets a @Public route through without a cookie or a lookup', async () => {
    const request: FakeRequest = {};
    await expect(
      guard.canActivate(contextFor(probe.open, Probe, request)),
    ).resolves.toBe(true);
    expect(userFromToken).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  it('honours @Public on the controller', async () => {
    await expect(
      guard.canActivate(
        contextFor(PublicProbe.prototype.inherited, PublicProbe, {}),
      ),
    ).resolves.toBe(true);
    expect(userFromToken).not.toHaveBeenCalled();
  });

  it('loads the user from the session cookie and puts it on the request', async () => {
    userFromToken.mockResolvedValue(deepa);
    const request: FakeRequest = { cookies: { fa_session: 'token-1' } };

    await expect(
      guard.canActivate(contextFor(probe.guarded, Probe, request)),
    ).resolves.toBe(true);
    expect(userFromToken).toHaveBeenCalledWith('token-1');
    expect(request.user).toEqual(deepa);
  });

  it.each<[string, FakeRequest]>([
    ['no cookie parser output', {}],
    ['no session cookie', { cookies: { other: 'x' } }],
    ['a non-string session cookie', { cookies: { fa_session: ['a', 'b'] } }],
  ])('rejects a request with %s with 401 and no lookup', async (_, request) => {
    const run = guard.canActivate(contextFor(probe.guarded, Probe, request));
    await expect(run).rejects.toThrow(UnauthorizedException);
    await expect(run).rejects.toThrow('Please sign in.');
    expect(userFromToken).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  it('rejects with 401 when the token names no active user', async () => {
    userFromToken.mockResolvedValue(null);
    const request: FakeRequest = { cookies: { fa_session: 'stale' } };

    await expect(
      guard.canActivate(contextFor(probe.guarded, Probe, request)),
    ).rejects.toThrow(new UnauthorizedException('Please sign in.'));
    expect(userFromToken).toHaveBeenCalledWith('stale');
    expect(request.user).toBeUndefined();
  });
});
