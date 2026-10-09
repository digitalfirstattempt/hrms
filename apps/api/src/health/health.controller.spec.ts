import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { HealthController } from './health.controller.js';

function controllerWith(queryRaw: () => Promise<unknown>) {
  const $queryRaw = vi.fn(queryRaw);
  const prisma = { $queryRaw } as unknown as PrismaService;
  return { controller: new HealthController(prisma), $queryRaw };
}

describe('HealthController', () => {
  it('reports ok and db up when the database answers', async () => {
    const { controller, $queryRaw } = controllerWith(() =>
      Promise.resolve([{ '?column?': 1 }]),
    );
    await expect(controller.check()).resolves.toEqual({
      status: 'ok',
      db: 'up',
    });
    expect($queryRaw).toHaveBeenCalledOnce();
  });

  it('logs and answers 503 with degraded and db down when the database is unreachable', async () => {
    const logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { controller, $queryRaw } = controllerWith(() =>
      Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:5433')),
    );
    const failed = controller.check();
    await expect(failed).rejects.toThrow(ServiceUnavailableException);
    await failed.catch((error: ServiceUnavailableException) => {
      expect(error.getStatus()).toBe(503);
      expect(error.getResponse()).toEqual({ status: 'degraded', db: 'down' });
    });
    expect($queryRaw).toHaveBeenCalledOnce();
    expect(logError).toHaveBeenCalledOnce();
    logError.mockRestore();
  });
});
