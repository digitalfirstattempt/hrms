-- T-2335 (NEW-057, D-22335): a person can no longer mute alerts, so old self-mutes must stop hiding them. Column kept.
UPDATE "users" SET "mutedNotificationKinds" = ARRAY[]::"NotificationKind"[] WHERE cardinality("mutedNotificationKinds") > 0;
