import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { SEED_OWNER, seedOwner } from './../src/prisma/seed.js';

// The seed Owner is the dev login, so this test leaves it in place.
describe('Dev seed (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listen on 127.0.0.1 ourselves (T-025). Otherwise supertest listens on `::` port 0 per
    // request and calls 127.0.0.1; macOS can hand out a port another process holds on
    // 127.0.0.1, and that process answers instead (a stray 400).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('is idempotent and the seeded Owner can log in', async () => {
    const first = await seedOwner(prisma);
    const second = await seedOwner(prisma);
    expect(second.id).toBe(first.id);
    expect(second.role).toBe('BOSS');
    expect(
      await prisma.user.count({ where: { email: SEED_OWNER.email } }),
    ).toBe(1);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: SEED_OWNER.email, password: SEED_OWNER.password })
      .expect(200);
    expect(res.body).toMatchObject({ name: 'Deepa', role: 'BOSS' });
    const header = res.headers['set-cookie'] as unknown as string[];
    expect(header.some((c) => c.startsWith('fa_session='))).toBe(true);
  });
});
