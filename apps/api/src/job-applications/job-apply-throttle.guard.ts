import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  IntakeThrottle,
  TooManyIntakeRequestsException,
} from '../client-onboarding/intake-throttle.js';

/**
 * Counts a public job page request per IP before anything else runs (T-1712), on the job page's own wider counters
 * (`IntakeThrottle.hitJob`), so a refused form never buffers a resume. A GET is a plain request, a multipart POST a
 * form with a resume, any other POST the form. Sets `Retry-After`.
 */
@Injectable()
export class JobApplyThrottleGuard implements CanActivate {
  constructor(private readonly throttle: IntakeThrottle) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const kind =
      req.method !== 'POST'
        ? 'request'
        : req.is('multipart/form-data')
          ? 'upload'
          : 'submit';
    try {
      this.throttle.hitJob(req.ip ?? '', kind);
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
