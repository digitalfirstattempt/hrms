-- CreateTable
CREATE TABLE "platform_notification_events" (
    "kind" "NotificationKind" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_notification_events_pkey" PRIMARY KEY ("kind")
);

-- AddForeignKey
ALTER TABLE "platform_notification_events" ADD CONSTRAINT "platform_notification_events_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
