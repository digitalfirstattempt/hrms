import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type AgencyBranding = components["schemas"]["AgencyBrandingResponse"];
export type AgencyBrandingInput = components["schemas"]["UpdateAgencyBrandingDto"];
export type NotificationTemplate = components["schemas"]["NotificationTemplateResponse"];
export type TemplateInput = components["schemas"]["UpdateNotificationTemplateDto"];

const KEY = "agency-branding";

/** The agency's invoice look (`GET /agency-branding`, Owner and Accounts). */
export function useAgencyBranding() {
  return useQuery({ queryKey: [KEY], queryFn: () => unwrap(api.GET("/agency-branding")) });
}

/** The logo as a data URL for the preview (fetched with the session; refetched whenever the branding's `updatedAt` moves). */
export function useAgencyLogo(version: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, "logo", version],
    queryFn: async () => {
      const blob = await unwrap(api.GET("/agency-branding/logo", { parseAs: "blob" }));
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("The logo could not be read."));
        reader.readAsDataURL(blob);
      });
    },
    enabled,
  });
}

export function useSaveAgencyBranding() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AgencyBrandingInput) => unwrap(api.PUT("/agency-branding", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Replaces the logo (`PUT /agency-branding/logo`, multipart). */
export function useUploadAgencyLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) =>
      unwrap(
        api.PUT("/agency-branding/logo", {
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

export function useRemoveAgencyLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.DELETE("/agency-branding/logo")),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

export function useNotificationTemplates() {
  return useQuery({ queryKey: [KEY, "templates"], queryFn: () => unwrap(api.GET("/agency-branding/templates")) });
}

export function useSaveNotificationTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, body }: { key: NotificationTemplate["key"]; body: TemplateInput }) =>
      unwrap(api.PUT("/agency-branding/templates/{key}", { params: { path: { key } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY, "templates"] }),
  });
}

export function useResetNotificationTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (key: NotificationTemplate["key"]) => unwrap(api.POST("/agency-branding/templates/{key}/reset", { params: { path: { key } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY, "templates"] }),
  });
}
