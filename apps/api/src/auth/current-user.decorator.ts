import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { SessionUser } from './dto/session-user.response.js';
import type { SessionRequest } from './session.guard.js';

/** The signed-in user, loaded from the database by `SessionGuard` on this request. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): SessionUser =>
    context.switchToHttp().getRequest<SessionRequest>().user,
);

/** The id of the device session the request's token names (T-867, D-174). */
export const CurrentSessionId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string =>
    context.switchToHttp().getRequest<SessionRequest>().sessionId,
);
