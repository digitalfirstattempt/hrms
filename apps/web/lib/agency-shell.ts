import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** What the staff shell shows of the agency (T-1531): its name and logo. Open to every signed-in person. */
export function useAgencyShell() {
  const info = useQuery({
    queryKey: ["agency-branding", "shell"],
    queryFn: () => unwrap(api.GET("/agency-branding/shell")),
    staleTime: 5 * 60_000,
  });
  const version = info.data?.logoVersion ?? null;
  const logo = useQuery({
    queryKey: ["agency-branding", "shell", "logo", version],
    queryFn: async () => {
      const blob = await unwrap(api.GET("/agency-branding/shell/logo", { parseAs: "blob" }));
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("The logo could not be read."));
        reader.readAsDataURL(blob);
      });
    },
    enabled: version !== null,
    staleTime: Infinity,
  });
  return { agencyName: info.data?.agencyName ?? null, logoUrl: logo.data ?? null };
}
