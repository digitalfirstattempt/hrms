import { ForbiddenException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RequestedWithMiddleware } from './requested-with.middleware.js';

function requestWith(method: string, headers: Record<string, string> = {}) {
  return { method, headers } as unknown as Request;
}

describe('RequestedWithMiddleware', () => {
  const middleware = new RequestedWithMiddleware();
  const res = {} as Response;

  it.each(['GET', 'HEAD', 'OPTIONS'])(
    'lets a %s through without the header',
    (method) => {
      const next = vi.fn<() => void>();
      middleware.use(requestWith(method), res, next);
      expect(next).toHaveBeenCalledOnce();
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'rejects a %s without the header with 403',
    (method) => {
      const next = vi.fn<() => void>();
      const run = () => middleware.use(requestWith(method), res, next);
      expect(run).toThrow(ForbiddenException);
      expect(run).toThrow(
        'This request is missing the X-Requested-With header.',
      );
      expect(next).not.toHaveBeenCalled();
    },
  );

  it('rejects an empty header value', () => {
    const next = vi.fn<() => void>();
    expect(() =>
      middleware.use(
        requestWith('POST', { 'x-requested-with': '' }),
        res,
        next,
      ),
    ).toThrow(ForbiddenException);
    expect(next).not.toHaveBeenCalled();
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'lets a %s with the header through',
    (method) => {
      const next = vi.fn<() => void>();
      middleware.use(
        requestWith(method, { 'x-requested-with': 'fetch' }),
        res,
        next,
      );
      expect(next).toHaveBeenCalledOnce();
    },
  );
});
