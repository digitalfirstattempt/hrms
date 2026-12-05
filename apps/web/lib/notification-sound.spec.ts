import { afterEach, describe, expect, it, vi } from "vitest";
import { NOTIFICATION_SOUND_PATH, playNotificationSound, shouldPlayNotificationSound } from "./notification-sound";

describe("shouldPlayNotificationSound (T-2433)", () => {
  it("stays silent on the first load, when there is no previous count", () => {
    expect(shouldPlayNotificationSound(undefined, 3)).toBe(false);
    expect(shouldPlayNotificationSound(undefined, 0)).toBe(false);
  });

  it("plays when the count rises", () => {
    expect(shouldPlayNotificationSound(2, 3)).toBe(true);
    expect(shouldPlayNotificationSound(0, 5)).toBe(true);
    expect(shouldPlayNotificationSound(0, 1)).toBe(true);
  });

  it("stays silent when the count falls", () => {
    expect(shouldPlayNotificationSound(3, 2)).toBe(false);
    expect(shouldPlayNotificationSound(1, 0)).toBe(false);
  });

  it("stays silent when the count is the same", () => {
    expect(shouldPlayNotificationSound(3, 3)).toBe(false);
    expect(shouldPlayNotificationSound(0, 0)).toBe(false);
  });

  it("stays silent when the new count is missing", () => {
    expect(shouldPlayNotificationSound(3, undefined)).toBe(false);
    expect(shouldPlayNotificationSound(undefined, undefined)).toBe(false);
  });
});

describe("playNotificationSound (T-2433)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("plays the chime from public/sounds", async () => {
    const play = vi.fn().mockResolvedValue(undefined);
    const Audio = vi.fn(function (this: { play: typeof play }) {
      this.play = play;
    });
    vi.stubGlobal("Audio", Audio);
    await playNotificationSound();
    expect(Audio).toHaveBeenCalledWith(NOTIFICATION_SOUND_PATH);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("stays silent when the browser rejects play() (autoplay rules)", async () => {
    const play = vi.fn().mockRejectedValue(new DOMException("blocked", "NotAllowedError"));
    vi.stubGlobal(
      "Audio",
      vi.fn(function (this: { play: typeof play }) {
        this.play = play;
      }),
    );
    await expect(playNotificationSound()).resolves.toBeUndefined();
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("stays silent when Audio is not available", async () => {
    vi.stubGlobal("Audio", undefined);
    await expect(playNotificationSound()).resolves.toBeUndefined();
  });
});
