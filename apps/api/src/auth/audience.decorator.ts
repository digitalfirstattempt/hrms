import { SetMetadata } from '@nestjs/common';

export const AUDIENCE_KEY = 'audience';

/** Who a route is for. Staff routes carry no mark: `SessionGuard` treats every route as staff. */
export type Audience = 'vendor';

/**
 * Marks a controller (or route) as part of the vendor portal (T-701, D-040). `SessionGuard` then
 * reads the **vendor** session cookie instead of the staff one and puts the vendor on
 * `request.vendor`; `RolesGuard` skips it (vendors have no role). A route without this mark can
 * never be reached with a vendor session, and a marked route never accepts a staff session, so
 * forgetting the mark fails closed (the vendor gets 401). Routes that must work without a
 * session (vendor login, logout) also need `@Public()`.
 */
export const VendorPortal = () =>
  SetMetadata(AUDIENCE_KEY, 'vendor' satisfies Audience);

export const VENDOR_SEAT_ALLOWED_KEY = 'vendorSeatAllowed';

/**
 * Lets a recruiter seat (T-886, D-369) use a vendor portal controller or route. `SessionGuard`
 * answers 403 to a seat on every `@VendorPortal()` route without this mark, so a route nobody
 * thought about is closed to seats (the main login passes everywhere). Mark only what a seat
 * needs: its own submissions, the assigned jobs (read only), its session and password.
 */
export const VendorSeatAllowed = () =>
  SetMetadata(VENDOR_SEAT_ALLOWED_KEY, true);
