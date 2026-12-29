import { Body, Controller, Post, UseInterceptors } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  CandidateImportInterceptor,
  DataMigrationInterceptor,
  IMPORT_ONE_FILE,
} from './import-upload.interceptor.js';

@Controller()
class Probe {
  @Post('candidates')
  @UseInterceptors(CandidateImportInterceptor)
  candidates(@Body() body: Record<string, string>) {
    return Object.keys(body);
  }

  @Post('migration')
  @UseInterceptors(DataMigrationInterceptor)
  migration(@Body() body: Record<string, string>) {
    return Object.keys(body);
  }
}

// T-2428: every text field of a route rides with the file, so its limit counts them all.
describe('import upload limits', () => {
  let app: INestApplication<App>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [Probe],
    }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });
  afterAll(() => app.close());

  const send = (path: string, fields: string[]) => {
    const req = request(app.getHttpServer()).post(path);
    for (const field of fields) void req.field(field, 'x');
    return req.attach('file', Buffer.from('a'), 'a.csv');
  };
  const CANDIDATE = [
    'mapping',
    'customMapping',
    'consentSource',
    'validateOnly',
    'vendorId',
    'vendorConsent',
    'requirementId',
  ];
  const MIGRATION = [
    'entity',
    'mapping',
    'customMapping',
    'consentSource',
    'validateOnly',
    'updateExisting',
  ];

  it.each([
    ['/candidates', CANDIDATE],
    ['/migration', MIGRATION],
  ])('%s takes the file with every text field of its form', async (p, all) => {
    const res = await send(p, all).expect(201);
    expect(res.body).toEqual(all);
  });

  it.each([
    ['/candidates', CANDIDATE],
    ['/migration', MIGRATION],
  ])('%s refuses one more', async (p, all) => {
    const res = await send(p, [...all, 'extra']).expect(400);
    expect((res.body as { message: string }).message).toBe(IMPORT_ONE_FILE);
  });
});
