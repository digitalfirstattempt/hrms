import { INestApplication, ValidationPipe } from '@nestjs/common';

/** Global app setup shared by main.ts and e2e tests, so tests run the same pipeline as production. */
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
}
