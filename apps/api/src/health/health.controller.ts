import {
  Controller,
  Get,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse } from '@nestjs/swagger';
import { Public } from '../auth/public.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HealthResponse } from './dto/health.response.js';

@Public()
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 200 when the database answers; 503 with `{ status: 'degraded', db: 'down' }` when not. */
  @Get()
  @ApiOkResponse({ type: HealthResponse })
  @ApiServiceUnavailableResponse({
    type: HealthResponse,
    description:
      'The database is unreachable: `{ status: degraded, db: down }`.',
  })
  async check(): Promise<HealthResponse> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch (error) {
      this.logger.error(
        'Health check: the database did not answer.',
        error instanceof Error ? error.stack : String(error),
      );
      const body: HealthResponse = { status: 'degraded', db: 'down' };
      throw new ServiceUnavailableException(body);
    }
    return { status: 'ok', db: 'up' };
  }
}
