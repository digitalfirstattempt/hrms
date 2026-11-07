import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { fileURLToPath } from 'node:url';
import { verifyPassword } from '../auth/password.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { SEED_OWNER, assertSeedAllowed, seedOwner } from './seed.js';

const SEED_PATH = fileURLToPath(new URL('./seed.ts', import.meta.url));

type UpsertArgs = {
  where: { agencyId_email: { agencyId: string; email: string } };
  create: Record<string, unknown>;
  update: Record<string, unknown>;
  select: Record<string, boolean>;
};

describe('seedOwner', () => {
  let upsert: ReturnType<typeof vi.fn>;
  let prisma: PrismaClient;

  beforeEach(() => {
    upsert = vi.fn().mockResolvedValue({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
      email: SEED_OWNER.email,
      role: 'BOSS',
    });
    prisma = { user: { upsert } } as unknown as PrismaClient;
  });

  const lastArgs = (): UpsertArgs =>
    upsert.mock.calls.at(-1)?.[0] as UpsertArgs;

  it('upserts an active BOSS named Deepa by the normalized seed email', async () => {
    await seedOwner(prisma);

    const args = lastArgs();
    expect(args.where).toEqual({
      agencyId_email: {
        agencyId: PLATFORM_AGENCY_ID,
        email: 'deepa@firstattempt.test',
      },
    });
    expect(args.create).toMatchObject({
      email: 'deepa@firstattempt.test',
      name: 'Deepa',
      role: 'BOSS',
      archivedAt: null,
    });
    // An existing (even archived or renamed) Owner is reset to the seed values.
    expect(args.update).toMatchObject({
      name: 'Deepa',
      role: 'BOSS',
      archivedAt: null,
    });
    expect(args.update).not.toHaveProperty('email');
  });

  it('stores an argon2 hash of the seed password, never the plain password', async () => {
    await seedOwner(prisma);

    const { create, update } = lastArgs();
    expect(create).not.toHaveProperty('password');
    expect(update).not.toHaveProperty('password');
    const hash = create.passwordHash as string;
    expect(hash).not.toBe(SEED_OWNER.password);
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, SEED_OWNER.password)).toBe(true);
    expect(update.passwordHash).toBe(hash);
  });

  it('returns only id, email and role, never the hash', async () => {
    const owner = await seedOwner(prisma);

    expect(lastArgs().select).toEqual({
      id: true,
      email: true,
      role: true,
    });
    expect(owner).toEqual({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
      email: SEED_OWNER.email,
      role: 'BOSS',
    });
  });

  it('upserts the same row on every run, so it is safe to run again', async () => {
    await seedOwner(prisma);
    await seedOwner(prisma);

    expect(upsert).toHaveBeenCalledTimes(2);
    const [first, second] = upsert.mock.calls.map((c) => c[0] as UpsertArgs);
    expect(second.where).toEqual(first.where);
    expect(upsert).not.toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ id: expect.anything() }),
      }),
    );
  });
});

describe('assertSeedAllowed', () => {
  const LOCAL = 'postgresql://hrms:hrms@localhost:5433/hrms';
  const REFUSED =
    'The dev seed only runs against a local database (localhost, 127.0.0.1 or ::1). Set SEED_ALLOW_REMOTE=1 to seed another database on purpose.';

  it('allows a loopback host with NODE_ENV unset or development, and returns the URL', () => {
    expect(assertSeedAllowed({ DATABASE_URL: LOCAL })).toBe(LOCAL);
    expect(
      assertSeedAllowed({ NODE_ENV: 'development', DATABASE_URL: LOCAL }),
    ).toBe(LOCAL);
    for (const host of ['127.0.0.1', '[::1]', 'db.localhost', 'LOCALHOST']) {
      const url = `postgresql://u:p@${host}:5432/x`;
      expect(assertSeedAllowed({ DATABASE_URL: url })).toBe(url);
    }
  });

  it('refuses NODE_ENV=production, even for a local database or with the override', () => {
    const message = 'The dev seed does not run when NODE_ENV=production.';
    expect(() =>
      assertSeedAllowed({ NODE_ENV: 'production', DATABASE_URL: LOCAL }),
    ).toThrow(message);
    expect(() =>
      assertSeedAllowed({
        NODE_ENV: 'production',
        DATABASE_URL: LOCAL,
        SEED_ALLOW_REMOTE: '1',
      }),
    ).toThrow(message);
  });

  it('refuses a missing DATABASE_URL', () => {
    expect(() => assertSeedAllowed({})).toThrow('DATABASE_URL is not set.');
    expect(() => assertSeedAllowed({ DATABASE_URL: '' })).toThrow(
      'DATABASE_URL is not set.',
    );
  });

  it('refuses a remote host unless SEED_ALLOW_REMOTE=1', () => {
    const remote = 'postgresql://u:p@db.example.com:5432/hrms';
    expect(() => assertSeedAllowed({ DATABASE_URL: remote })).toThrow(REFUSED);
    expect(() =>
      assertSeedAllowed({ DATABASE_URL: remote, SEED_ALLOW_REMOTE: 'true' }),
    ).toThrow(REFUSED);
    expect(
      assertSeedAllowed({ DATABASE_URL: remote, SEED_ALLOW_REMOTE: '1' }),
    ).toBe(remote);
  });

  it('refuses a host that only looks local', () => {
    for (const host of ['localhost.example.com', 'notlocalhost', '10.0.0.5']) {
      expect(() =>
        assertSeedAllowed({ DATABASE_URL: `postgresql://u:p@${host}/x` }),
      ).toThrow(REFUSED);
    }
  });

  it('refuses a socket URL (no host), a host= override and an unparsable URL', () => {
    for (const url of [
      'postgresql:///hrms?host=/var/run/postgresql',
      'postgresql://u@%2Fvar%2Frun%2Fpostgresql/hrms',
      'postgresql://localhost/hrms?host=db.example.com',
      'host=localhost dbname=hrms',
    ]) {
      expect(() => assertSeedAllowed({ DATABASE_URL: url })).toThrow(REFUSED);
    }
  });
});

// The script entry runs only when seed.ts is the process entry point. These
// tests make it the entry point, mock the client, and import a fresh copy.
describe('seed script entry', () => {
  const upsert = vi.fn();
  const disconnect = vi.fn();
  const clientOptions = vi.fn();
  const adapterOptions = vi.fn();
  const originalArgv = [...process.argv];

  beforeEach(() => {
    vi.resetModules();
    upsert.mockReset().mockResolvedValue({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
      email: SEED_OWNER.email,
      role: 'BOSS',
    });
    disconnect.mockReset().mockResolvedValue(undefined);
    clientOptions.mockReset();
    adapterOptions.mockReset();

    vi.doMock('@prisma/adapter-pg', () => ({
      PrismaPg: class {
        constructor(options: unknown) {
          adapterOptions(options);
        }
      },
    }));
    vi.doMock('../generated/prisma/client.js', async (importOriginal) => {
      const actual =
        await importOriginal<typeof import('../generated/prisma/client.js')>();
      return {
        ...actual,
        PrismaClient: class {
          user = { upsert };
          $disconnect = disconnect;
          constructor(options: unknown) {
            clientOptions(options);
          }
        },
      };
    });

    process.argv[1] = SEED_PATH;
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('SEED_ALLOW_REMOTE', '');
    vi.stubEnv('DATABASE_URL', 'postgresql://deepa@localhost:5433/seed_test');
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.argv.splice(0, process.argv.length, ...originalArgv);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.doUnmock('@prisma/adapter-pg');
    vi.doUnmock('../generated/prisma/client.js');
  });

  it('seeds the Owner over DATABASE_URL, logs it, then disconnects', async () => {
    await import('./seed.js');

    expect(adapterOptions).toHaveBeenCalledWith({
      connectionString: 'postgresql://deepa@localhost:5433/seed_test',
    });
    expect(clientOptions).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          agencyId_email: {
            agencyId: PLATFORM_AGENCY_ID,
            email: SEED_OWNER.email,
          },
        },
      }),
    );
    expect(console.log).toHaveBeenCalledWith(
      `Seeded Owner ${SEED_OWNER.email} (BOSS).`,
    );
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('disconnects even when seeding fails', async () => {
    upsert.mockRejectedValue(new Error('db down'));

    await expect(import('./seed.js')).rejects.toThrow('db down');
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(console.log).not.toHaveBeenCalled();
  });

  it('refuses to run when NODE_ENV=production', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    await expect(import('./seed.js')).rejects.toThrow(
      'The dev seed does not run when NODE_ENV=production.',
    );
    expect(clientOptions).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('refuses a remote database before it creates a client, unless SEED_ALLOW_REMOTE=1', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://u:p@db.example.com:5432/hrms');

    await expect(import('./seed.js')).rejects.toThrow(
      'The dev seed only runs against a local database',
    );
    expect(clientOptions).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();

    vi.resetModules();
    vi.stubEnv('SEED_ALLOW_REMOTE', '1');
    await import('./seed.js');
    expect(clientOptions).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('fails clearly when DATABASE_URL is not set', async () => {
    vi.stubEnv('DATABASE_URL', '');

    await expect(import('./seed.js')).rejects.toThrow(
      'DATABASE_URL is not set.',
    );
    expect(clientOptions).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('does not run when another file is the entry point', async () => {
    process.argv[1] = fileURLToPath(new URL('./other.ts', import.meta.url));

    const mod = await import('./seed.js');

    expect(typeof mod.seedOwner).toBe('function');
    expect(clientOptions).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('does not run when there is no entry script argument', async () => {
    process.argv.splice(1);

    await import('./seed.js');

    expect(clientOptions).not.toHaveBeenCalled();
  });
});
