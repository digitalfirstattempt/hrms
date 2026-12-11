import { AsyncLocalStorage } from 'node:async_hooks';
import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';

const actor = new AsyncLocalStorage<string>();

/**
 * The signed-in person whose request is running, or undefined in a job (a runner tick, a bell poll's own write is
 * still a request). `createNotifications` reads it so the Owner's copy of an event never goes to the person who
 * caused it (T-2450, D-22450): a writer already drops the caller from its own rows, and this keeps the copy path to
 * the same rule without every one of its callers passing the caller in.
 */
export function currentActorId(): string | undefined {
  return actor.getStore();
}

/** Runs `work` with `id` as the current actor; used by the interceptor and by specs. */
export function runAsActor<T>(id: string, work: () => T): T {
  return actor.run(id, work);
}

/**
 * Sets the current actor for the rest of a request, after the guards have put the session user on it (the guard
 * loads the user from the database every request, so this is never the JWT's claim).
 */
@Injectable()
export class RequestActorInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: { id?: unknown } }>();
    const id = request?.user?.id;
    if (typeof id !== 'string') return next.handle();
    return new Observable((subscriber) =>
      actor.run(id, () => next.handle().subscribe(subscriber)),
    );
  }
}
