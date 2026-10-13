import { SetMetadata } from '@nestjs/common';

export const AUDIENCE_KEY = 'audience';

/** Who a route is for. Staff routes carry no mark: `SessionGuard` treats every route as staff. */
export type Audience = 'vendor';

/**
 * Marks a controller (or route) as part of the vendor portal (T-701, D-038). `SessionGuard` then
 * reads the **vendor** session cookie instead of the staff one and puts the vendor on
 * `request.vendor`; `RolesGuard` skips it (vendors have no role). A route without this mark can
 * never be reached with a vendor session, and a marked route never accepts a staff session, so
 * forgetting the mark fails closed (the vendor gets 401). Routes that must work without a
 * session (vendor login, logout) also need `@Public()`.
 */
export const VendorPortal = () =>
  SetMetadata(AUDIENCE_KEY, 'vendor' satisfies Audience);
