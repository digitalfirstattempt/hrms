import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';

describe('X-Requested-With (e2e)', () => {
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

  it('rejects a POST without the header with 403', () => {
    return request(app.getHttpServer())
      .post('/api/v1/health')
      .expect(403)
      .expect({
        statusCode: 403,
        message: 'This request is missing the X-Requested-With header.',
        error: 'Forbidden',
      });
  });

  it('lets a POST with the header through to routing', () => {
    return request(app.getHttpServer())
      .post('/api/v1/health')
      .set('X-Requested-With', 'fetch')
      .expect(404);
  });

  it('does not need the header on GET', () => {
    return request(app.getHttpServer()).get('/api/v1/health').expect(200);
  });

  afterEach(async () => {
    await app.close();
  });
});
