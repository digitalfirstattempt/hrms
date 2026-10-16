import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

const logger = new Logger('PrismaPool');

/**
 * An error on an idle pooled connection (the database restarted, a network drop) or on a
 * connection in use. `pg` emits it as an event, and with no listener it is lost. Only the
 * message is logged: the connection string never appears in it and is not added here.
 */
export function logPoolError(scope: 'pool' | 'connection') {
  return (error: Error): void => {
    logger.error(`Database ${scope} error: ${error.message}`);
  };
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(config: ConfigService) {
    super({
      adapter: new PrismaPg(
        { connectionString: config.getOrThrow<string>('DATABASE_URL') },
        {
          onPoolError: logPoolError('pool'),
          onConnectionError: logPoolError('connection'),
        },
      ),
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
