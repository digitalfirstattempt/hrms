import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Feedback = components["schemas"]["FeedbackResponse"];
export type FeedbackListParams = NonNullable<operations["FeedbackController_list"]["parameters"]["query"]>;

const FEEDBACK = "feedback";

/** One page of feedback the caller can see (`GET /feedback`): a recruiter's own, a TL's team's. */
export function useFeedback(params: FeedbackListParams) {
  return useQuery({
    queryKey: [FEEDBACK, "list", params],
    queryFn: () => unwrap(api.GET("/feedback", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** A recruiter sends today's update. */
export function useSendFeedback() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["CreateFeedbackDto"]) => unwrap(api.POST("/feedback", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [FEEDBACK] }),
  });
}

/** A TL marks a team member's feedback reviewed, with an optional reply. */
export function useReviewFeedback() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: components["schemas"]["ReviewFeedbackDto"] }) =>
      unwrap(api.POST("/feedback/{id}/review", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [FEEDBACK] }),
  });
}
