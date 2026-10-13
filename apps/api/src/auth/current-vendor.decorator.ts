import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { VendorRequest, VendorSession } from './vendor-session.js';

/** The signed-in vendor, loaded from the database by `SessionGuard` on a `@VendorPortal()` route. */
export const CurrentVendor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): VendorSession =>
    context.switchToHttp().getRequest<VendorRequest>().vendor,
);
