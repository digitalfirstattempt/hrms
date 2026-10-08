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

  it('reports degraded and db down instead of throwing when the database is unreachable', async () => {
    const { controller, $queryRaw } = controllerWith(() =>
      Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:5433')),
    );
    await expect(controller.check()).resolves.toEqual({
      status: 'degraded',
      db: 'down',
    });
    expect($queryRaw).toHaveBeenCalledOnce();
  });
});
