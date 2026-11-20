import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  IntakeThrottle,
  TooManyIntakeRequestsException,
} from './intake-throttle.js';

/**
 * What a public intake request counts as. Saving or opening a vendor's saved registration form (T-2150, D-2430) is a
 * plain request, so a vendor who saves often still has its registration submits left. The first save on the agency's
 * public page mails the resume link (T-2150a, D-22150a), so it is a submit: a stranger cannot mail more than the
 * submit cap an hour from one address. Saving that form again (`PUT`) and opening it stay plain.
 */
export function intakeKind(
  method: string,
  path: string,
): 'request' | 'submit' | 'upload' {
  if (method !== 'POST') return 'request';
  if (path.endsWith('/documents')) return 'upload';
  if (/\/vendor-registration\/public\/[^/]+\/drafts(\/resume)?$/.test(path)) {
    return 'request';
  }
  if (/\/vendor-registration\/agency\/[^/]+\/drafts\/resume$/.test(path)) {
    return 'request';
  }
  return 'submit';
}

/**
 * Counts a public intake request against the per-IP limits before anything else runs, so a
 * refused request never buffers an upload (guards run before interceptors). A GET is a plain
 * request, a POST to `/documents` an upload and any other POST the form. Sets `Retry-After`.
 */
@Injectable()
export class IntakeThrottleGuard implements CanActivate {
  constructor(private readonly throttle: IntakeThrottle) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const kind = intakeKind(req.method, req.path);
    try {
      this.throttle.hit(req.ip ?? '', kind);
    } catch (error) {
      if (error instanceof TooManyIntakeRequestsException) {
        http
          .getResponse<Response>()
          .setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      throw error;
    }
    return true;
  }
}
