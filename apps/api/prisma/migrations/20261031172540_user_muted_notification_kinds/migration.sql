-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mutedNotificationKinds" "NotificationKind"[] DEFAULT ARRAY[]::"NotificationKind"[];
