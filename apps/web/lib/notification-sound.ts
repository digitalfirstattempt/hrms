/** The short chime in `public/sounds` (T-2433, D-22433): a 0.15 s tone, about 1 KB. */
export const NOTIFICATION_SOUND_PATH = "/sounds/notification.wav";

/**
 * Whether the unread count rising from `previous` to `next` should make a sound (T-2433). Only a rise counts: the first
 * load (no previous count), a fall, the same count again and a missing count are all silent.
 */
export function shouldPlayNotificationSound(previous: number | undefined, next: number | undefined): boolean {
  return typeof previous === "number" && typeof next === "number" && next > previous;
}

/**
 * Plays the chime once. A browser may refuse a sound the person has not asked for (autoplay rules): the rejected
 * promise is swallowed, so a blocked sound is silent and never an error or a toast.
 */
export async function playNotificationSound(): Promise<void> {
  try {
    await new Audio(NOTIFICATION_SOUND_PATH).play();
  } catch {
    // Autoplay blocked or no audio support: stay silent.
  }
}
