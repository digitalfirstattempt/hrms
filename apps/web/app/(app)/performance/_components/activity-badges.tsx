import { ACTIVITY_BADGES, type ActivityBadgeCode } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const BADGE_TONE: Record<ActivityBadgeCode, Tone> = {
  FIRST_JOINING: "info",
  FIVE_JOININGS: "success",
  TOP_OF_MONTH: "warning",
};

/** The activity badges a person holds for the month (T-813, D-141), as pills. The API derives them; nothing here decides. */
export function ActivityBadges({ badges }: { badges: readonly ActivityBadgeCode[] }) {
  if (badges.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1" aria-label="Badges">
      {badges.map((code) => (
        <li key={code} title={ACTIVITY_BADGES[code].description}>
          <StatusBadge tone={BADGE_TONE[code]}>{ACTIVITY_BADGES[code].label}</StatusBadge>
        </li>
      ))}
    </ul>
  );
}
