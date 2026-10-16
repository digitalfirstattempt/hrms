import { SetMetadata } from '@nestjs/common';

export const ALLOW_OUTSIDE_SHIFT = 'allowOutsideShift';

/**
 * Lets a route run after the caller's shift ended (D-028). `SessionGuard` skips only the shift
 * window for it: the session must still be valid, the user still active, and the role is still
 * read fresh. Only for routes that must close work started inside the shift (attendance
 * check-out and today); every other route stays refused with `OUTSIDE_SHIFT`.
 */
export const AllowOutsideShift = () => SetMetadata(ALLOW_OUTSIDE_SHIFT, true);
