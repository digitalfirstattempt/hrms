import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import { PrismaExceptionFilter } from './common/prisma-exception.filter.js';
import { validationException } from './common/validation-errors.js';

/** Global app setup shared by main.ts and e2e tests, so tests run the same pipeline as production. */
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationException,
    }),
  );
  app.useGlobalFilters(new PrismaExceptionFilter());
}

/**
 * `TRUST_PROXY_HOPS`: how many reverse proxies in front of the API to trust for the client IP
 * (`req.ip`, which the login throttle counts, D-020). `0` = no proxy: the socket address. Applied
 * only in `main.ts`, so e2e tests use the socket address.
 */
export function trustProxyHops(config: ConfigService): number {
  const raw = config.getOrThrow<string>('TRUST_PROXY_HOPS');
  const hops = Number(raw);
  if (raw.trim() === '' || !Number.isInteger(hops) || hops < 0) {
    throw new Error(
      'TRUST_PROXY_HOPS must be a whole number of proxies, 0 or more, for example 0.',
    );
  }
  return hops;
}
