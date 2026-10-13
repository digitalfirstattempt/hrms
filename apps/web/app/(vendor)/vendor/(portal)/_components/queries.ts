import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { errorMessage, unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { VENDOR_PORTAL } from "@/lib/vendor-session";

export type VendorSubmission = components["schemas"]["VendorSubmissionResponse"];
export type SubmitCandidateBody = components["schemas"]["SubmitCandidateDto"];
export type SubmissionListParams = NonNullable<operations["VendorPortalController_list"]["parameters"]["query"]>;

/** Every key of the vendor portal starts with this slug; `lib/vendor-session.ts` owns the session key under it. */
const SUBMISSIONS = [VENDOR_PORTAL, "submissions"] as const;

/** One page of the signed-in vendor's own submissions (`GET /vendor-portal/submissions`). */
export function useSubmissions(params: SubmissionListParams) {
  return useQuery({
    queryKey: [...SUBMISSIONS, "list", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/submissions", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Sends the resume as multipart. The generated type says `string` (binary); the real body is the file. */
function putResume(id: string, file: File) {
  return unwrap(
    api.PUT("/vendor-portal/submissions/{id}/resume", {
      params: { path: { id } },
      body: { file: "" },
      bodySerializer: () => {
        const form = new FormData();
        form.append("file", file);
        return form;
      },
    }),
  );
}

/** The candidate was saved, but its resume did not upload; the vendor can add it from "My submissions". */
export class ResumeNotUploaded extends Error {
  constructor(
    readonly submission: VendorSubmission,
    reason: unknown,
  ) {
    super(errorMessage(reason));
    this.name = "ResumeNotUploaded";
  }
}

/**
 * Submits a candidate (`POST /vendor-portal/submissions`), then uploads the resume
 * (`PUT /vendor-portal/submissions/:id/resume`). Two requests, like the staff candidate form: if
 * the second fails the candidate exists without a resume and the error is `ResumeNotUploaded`.
 */
export function useSubmitCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ body, resume }: { body: SubmitCandidateBody; resume: File }) => {
      const submission = await unwrap(api.POST("/vendor-portal/submissions", { body }));
      try {
        await putResume(submission.id, resume);
      } catch (error) {
        throw new ResumeNotUploaded(submission, error);
      }
      return submission;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: [...SUBMISSIONS] }),
  });
}

/** Adds or replaces the resume of one of the vendor's submissions. */
export function useUploadResume() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => putResume(id, file),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...SUBMISSIONS] }),
  });
}
