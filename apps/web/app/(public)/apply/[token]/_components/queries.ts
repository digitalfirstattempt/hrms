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

/** Sends the form (`POST /public/jobs/:token/apply`): JSON, or multipart with the same fields when a resume is attached (T-1712). */
export function useApply(token: string) {
  return useMutation({
    mutationFn: ({ resume, ...body }: ApplyBody & { resume: File | null }) =>
      unwrap(
        api.POST("/public/jobs/{token}/apply", {
          params: { path: { token } },
          body,
          ...(resume && {
            bodySerializer: (fields: ApplyBody) => {
              const form = new FormData();
              for (const [key, value] of Object.entries(fields)) {
                if (value !== null && value !== undefined) form.append(key, String(value));
              }
              form.append("resume", resume);
              return form;
            },
          }),
        }),
      ),
  });
}
