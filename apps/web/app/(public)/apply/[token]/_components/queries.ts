import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { ApiError, unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type PublicJob = components["schemas"]["PublicJobResponse"];
export type ApplyBody = components["schemas"]["ApplyDto"];

/** The open job behind a link (`GET /public/jobs/:token`). No session; never retried on a 404 (the job is simply not open). */
export function usePublicJob(token: string) {
  return useQuery({
    queryKey: ["apply", token],
    queryFn: () => unwrap(api.GET("/public/jobs/{token}", { params: { path: { token } } })),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    refetchOnWindowFocus: false,
  });
}

export function useApply(token: string) {
  return useMutation({
    mutationFn: (body: ApplyBody) => unwrap(api.POST("/public/jobs/{token}/apply", { params: { path: { token } }, body })),
  });
}
