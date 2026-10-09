import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp, trustProxyHops } from './app.setup.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  // A number, never a string: Express reads a string as a list of trusted addresses.
  app.set('trust proxy', trustProxyHops(config));
  configureApp(app);
  app.enableCors({
    origin: config.getOrThrow<string>('WEB_ORIGIN'),
    credentials: true,
  });
  app.enableShutdownHooks();
  await app.listen(config.getOrThrow<string>('API_PORT'));
}
await bootstrap();
