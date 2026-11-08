import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiPaymentRequiredResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { PUBLIC_API_PATH } from '@fa/shared';
import { Public } from '../auth/public.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApiKeyGuard, type PublicApiRequest } from './api-key.guard.js';
import { PublicPingResponse } from './dto/api-key.response.js';

/**
 * The public API (T-1571, D-1100): routes an agency's own software calls with an API key instead of a session. Every
 * route here is `@Public()` (no session) and behind `ApiKeyGuard`, which counts the call against the plan. Add a route
 * here, never a keyed route elsewhere, so every call is counted.
 */
@Controller(PUBLIC_API_PATH)
@Public()
@UseGuards(ApiKeyGuard)
@ApiUnauthorizedResponse({
  description: 'No key, an unknown key or a revoked key.',
})
@ApiPaymentRequiredResponse({
  description:
    "The month's API calls of the plan are used up (PLAN_LIMIT_REACHED).",
})
export class PublicApiController {
  constructor(private readonly prisma: PrismaService) {}

  /** Proves a key works and names the agency it belongs to. */
  @Get('v1/ping')
  @ApiOkResponse({ type: PublicPingResponse })
  async ping(@Req() request: PublicApiRequest): Promise<PublicPingResponse> {
    const agency = await this.prisma.agency.findUniqueOrThrow({
      where: { id: request.apiAgencyId },
      select: { name: true },
    });
    return { ok: true, agency: agency.name };
  }
}
