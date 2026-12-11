import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import {
  RequestActorInterceptor,
  currentActorId,
  runAsActor,
} from './request-actor.js';

const ID = '00000000-0000-4000-8000-000000000001';

function contextOf(user: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('request actor (T-2450)', () => {
  it('is undefined outside a request, such as a runner tick', () => {
    expect(currentActorId()).toBeUndefined();
  });

  it('runAsActor sets it for the work and restores it after', async () => {
    await runAsActor(ID, async () => {
      await Promise.resolve();
      expect(currentActorId()).toBe(ID);
    });
    expect(currentActorId()).toBeUndefined();
  });

  it('the interceptor sets the session user for the handler, across an await', async () => {
    let seen: string | undefined;
    const handler: CallHandler = {
      handle: () => {
        seen = currentActorId();
        return of('ok');
      },
    };
    const result = await lastValueFrom(
      new RequestActorInterceptor().intercept(contextOf({ id: ID }), handler),
    );
    expect(result).toBe('ok');
    expect(seen).toBe(ID);
    expect(currentActorId()).toBeUndefined();
  });

  it.each([undefined, {}, { id: 5 }])(
    'the interceptor sets nothing for a request with user %j (a public route)',
    async (user) => {
      let seen: string | undefined = 'unset';
      const handler: CallHandler = {
        handle: () => {
          seen = currentActorId();
          return of('ok');
        },
      };
      await lastValueFrom(
        new RequestActorInterceptor().intercept(contextOf(user), handler),
      );
      expect(seen).toBeUndefined();
    },
  );
});
