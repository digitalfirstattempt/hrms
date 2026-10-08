import { ForbiddenException, Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Rejects state-changing requests without `X-Requested-With` (D-006). A cross-site HTML form
 * cannot set that header, and a cross-site script cannot send it without passing CORS.
 */
@Injectable()
export class RequestedWithMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    if (!SAFE_METHODS.has(req.method) && !req.headers['x-requested-with']) {
      throw new ForbiddenException(
        'This request is missing the X-Requested-With header.',
      );
    }
    next();
  }
}
