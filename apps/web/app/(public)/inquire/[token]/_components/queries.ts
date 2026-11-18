import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { ApiError, unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type PublicInquiryBody = components["schemas"]["PublicClientInquiryDto"];

/** The agency behind a form link (`GET /public/client-inquiries/:token`). No session; never retried on a 404. */
export function usePublicInquiryForm(token: string) {
  return useQuery({
    queryKey: ["inquire", token],
    queryFn: () => unwrap(api.GET("/public/client-inquiries/{token}", { params: { path: { token } } })),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    refetchOnWindowFocus: false,
  });
}

/** Sends the form (`POST /public/client-inquiries/:token`), JSON only. */
export function useSendInquiry(token: string) {
  return useMutation({
    mutationFn: (body: PublicInquiryBody) => unwrap(api.POST("/public/client-inquiries/{token}", { params: { path: { token } }, body })),
  });
}
