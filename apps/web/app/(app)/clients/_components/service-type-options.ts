import { CLIENT_SERVICE_TYPES, isOwner, type ClientServiceType } from "@fa/shared";
import { useAppSettings } from "../../settings/_components/queries";
import { useCurrentUser } from "@/lib/session";

/**
 * The service types a form offers. Both services is offered only while the Owner's setting allows it, or to a record already
 * Both (T-2347a, D-22347a). The settings are Owner-only, so every other role treats the setting as off; the API refuses Both
 * either way.
 */
export function useServiceTypeOptions(current: ClientServiceType | null | undefined): ClientServiceType[] {
  const settings = useAppSettings(isOwner(useCurrentUser().role));
  const allowBoth = settings.data?.find((s) => s.key === "clients.allowBothServiceType")?.value === true;
  return CLIENT_SERVICE_TYPES.filter((s) => s !== "BOTH" || allowBoth || current === "BOTH");
}
