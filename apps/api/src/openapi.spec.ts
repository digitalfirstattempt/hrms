import { Test } from '@nestjs/testing';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { createOpenApiDocument } from './openapi.js';

// `openapi.json` is the contract the web client is generated from. This fails when a DTO or
// response class changed without regenerating it. Fix: `pnpm api:generate` from the repo root.
it('openapi.json matches the API', async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  const document = createOpenApiDocument(app);
  await app.close();
  await expect(`${JSON.stringify(document, null, 2)}\n`).toMatchFileSnapshot(
    '../openapi.json',
  );
});
