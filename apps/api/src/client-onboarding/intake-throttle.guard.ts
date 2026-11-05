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
    const kind =
      req.method !== 'POST'
        ? 'request'
        : req.path.endsWith('/documents')
          ? 'upload'
          : 'submit';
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
