import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';

describe('Health (e2e)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listen on 127.0.0.1 ourselves (T-025). Otherwise supertest listens on `::` port 0 per
    // request and calls 127.0.0.1; macOS can hand out a port another process holds on
    // 127.0.0.1, and that process answers instead (a stray 400).
    await app.listen(0, '127.0.0.1');
  });

  it('GET /api/v1/health reports db up', () => {
    return request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200)
      .expect({ status: 'ok', db: 'up' });
  });

  afterEach(async () => {
    await app.close();
  });
});
