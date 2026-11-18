import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  LINK_NOT_AVAILABLE,
  looksLikeToken,
} from '../client-onboarding/onboarding-token.js';
import { VendorRegistrationPublicService } from './vendor-registration-public.service.js';

/** The `:token` path parameter, or the one 404 when it is not shaped like a token. */
function tokenOf(context: ExecutionContext): string {
  const token = context.switchToHttp().getRequest<Request>().params.token;
  if (typeof token !== 'string' || !looksLikeToken(token)) {
    throw new NotFoundException(LINK_NOT_AVAILABLE);
  }
  return token;
}

/**
 * Refuses a registration to a shared link that is not open before the upload interceptor reads any file (T-2090,
 * D-2200): guards run before interceptors. The service checks the link again when it writes.
 */
@Injectable()
export class OpenRegistrationLinkGuard implements CanActivate {
  constructor(private readonly registration: VendorRegistrationPublicService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.registration.open(tokenOf(context));
    return true;
  }
}

/** The same for the agency's public page (T-2090, D-2200): an unknown token or a closed page is the one 404. */
@Injectable()
export class OpenAgencyPageGuard implements CanActivate {
  constructor(private readonly registration: VendorRegistrationPublicService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.registration.openAgency(tokenOf(context));
    return true;
  }
}
