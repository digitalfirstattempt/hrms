/** True once there has been no input for `idleMinutes` (T-818, D-156). */
export function isIdle(lastInputAt: number, now: number, idleMinutes: number): boolean {
  return now - lastInputAt >= idleMinutes * 60_000;
}
