import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';

/** Lets a route run without a session. Every other route needs one (`SessionGuard`, D-007). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
