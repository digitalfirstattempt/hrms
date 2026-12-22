"use client";

import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { isIdle } from "@/lib/idle";
import { invalidateAttendance } from "@/lib/query-keys";

export type TodayAttendance = components["schemas"]["TodayAttendanceResponse"];

/** Every attendance key starts with the slug, so one invalidation refreshes the day, the board and leave. */
const ATTENDANCE = "attendance";

/** How often the open tab asks whether the person has been idle long enough. Input itself costs nothing. */
const IDLE_CHECK_MS = 15_000;

/** Input that counts as someone being at the keyboard. No screen or window tracking (D-132). */
const INPUT_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;

/** The caller's day (`GET /attendance/today`): shift, status and today's check-in. Read by Attendance and the autopilot. */
export function useTodayAttendance() {
  return useQuery({
    queryKey: [ATTENDANCE, "today"],
    queryFn: () => unwrap(api.GET("/attendance/today")),
  });
}

/**
 * Automatic attendance while the app is open (T-818, D-156). Signing in already checked the person in; this
 * covers a session that outlives the day (check in once when today has no row) and idle time: after
 * `idleMinutes` with no keyboard, mouse or touch input it reports the idle start, and the next input ends that
 * automatic break. A break the person started with the button is never ended by input. Errors are ignored: the
 * Attendance page and its buttons stay the way to fix a day.
 */
export function useAutoAttendance() {
  const queryClient = useQueryClient();
  const { data } = useTodayAttendance();
  const lastInput = useRef(0);
  const busy = useRef(false);
  const latest = useRef<TodayAttendance | undefined>(undefined);
  useEffect(() => {
    latest.current = data;
  }, [data]);

  const run = useCallback(
    async (call: () => Promise<unknown>) => {
      if (busy.current) return;
      busy.current = true;
      try {
        await call();
      } catch {
        // A 409 or 403 means the day moved on elsewhere; the read below shows the truth.
      } finally {
        // Free only once the new day is read: input in between would act on the old one and end the same break twice.
        await invalidateAttendance(queryClient);
        busy.current = false;
      }
    },
    [queryClient],
  );

  // A session that outlives the day: today has no row yet, so check in once.
  const day = data?.day;
  const needsCheckIn = data?.status === "NOT_CHECKED_IN" && data.record === null;
  useEffect(() => {
    if (needsCheckIn) void run(() => unwrap(api.POST("/attendance/check-in")));
  }, [day, needsCheckIn, run]);

  useEffect(() => {
    lastInput.current = Date.now();
    const onInput = () => {
      lastInput.current = Date.now();
      const today = latest.current;
      if (today?.breakStartedAt && today.breakAuto) void run(() => unwrap(api.POST("/attendance/break/end")));
    };
    for (const name of INPUT_EVENTS) window.addEventListener(name, onInput, { passive: true });
    const timer = window.setInterval(() => {
      const today = latest.current;
      if (!today?.record || today.record.checkOutAt || today.breakStartedAt) return;
      if (!isIdle(lastInput.current, Date.now(), today.idleMinutes)) return;
      const idleSince = new Date(lastInput.current).toISOString();
      void run(() => unwrap(api.POST("/attendance/idle", { body: { idleSince } })));
    }, IDLE_CHECK_MS);
    return () => {
      for (const name of INPUT_EVENTS) window.removeEventListener(name, onInput);
      window.clearInterval(timer);
    };
  }, [run]);
}
