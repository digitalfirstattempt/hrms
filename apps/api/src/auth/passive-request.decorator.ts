import { SetMetadata } from '@nestjs/common';

export const PASSIVE_REQUEST = 'passiveRequest';

/**
 * Marks a route the web app calls on a timer, not because the person did something (the bell's unread count, the
 * live presence board). `SessionGuard` does not record such a request as activity (T-798, D-132), so an open tab
 * left alone still turns idle. Every other signed-in route counts.
 */
export const PassiveRequest = () => SetMetadata(PASSIVE_REQUEST, true);
