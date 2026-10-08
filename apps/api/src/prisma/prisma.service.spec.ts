import type { ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma.service.js';

describe('PrismaService', () => {
  const config = (url: string | undefined) =>
    ({
      getOrThrow: vi.fn((key: string) => {
        if (url === undefined) throw new Error(`${key} is not set`);
        return url;
      }),
    }) as unknown as ConfigService & { getOrThrow: ReturnType<typeof vi.fn> };

  it('reads DATABASE_URL with getOrThrow', () => {
    const cfg = config('postgresql://deepa@localhost:5433/unit_test');

    new PrismaService(cfg);

    expect(cfg.getOrThrow).toHaveBeenCalledWith('DATABASE_URL');
  });

  it('fails at construction when DATABASE_URL is missing', () => {
    expect(() => new PrismaService(config(undefined))).toThrow(
      'DATABASE_URL is not set',
    );
  });

  it('disconnects when the module is destroyed', async () => {
    const service = new PrismaService(
      config('postgresql://deepa@localhost:5433/unit_test'),
    );
    const disconnect = vi
      .spyOn(service, '$disconnect')
      .mockResolvedValue(undefined);

    await service.onModuleDestroy();

    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
