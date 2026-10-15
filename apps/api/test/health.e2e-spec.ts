import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bootApp } from './helpers.js';

describe('Health (e2e)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    ({ app } = await bootApp());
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
