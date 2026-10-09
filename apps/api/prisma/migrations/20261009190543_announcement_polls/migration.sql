-- CreateTable
CREATE TABLE "announcement_poll_options" (
    "id" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "announcement_poll_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcement_poll_votes" (
    "id" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "announcement_poll_votes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "announcement_poll_options_announcementId_position_key" ON "announcement_poll_options"("announcementId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "announcement_poll_options_announcementId_id_key" ON "announcement_poll_options"("announcementId", "id");

-- CreateIndex
CREATE INDEX "announcement_poll_votes_announcementId_optionId_idx" ON "announcement_poll_votes"("announcementId", "optionId");

-- CreateIndex
CREATE INDEX "announcement_poll_votes_userId_idx" ON "announcement_poll_votes"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "announcement_poll_votes_announcementId_userId_key" ON "announcement_poll_votes"("announcementId", "userId");

-- AddForeignKey
ALTER TABLE "announcement_poll_options" ADD CONSTRAINT "announcement_poll_options_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_poll_votes" ADD CONSTRAINT "announcement_poll_votes_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_poll_votes" ADD CONSTRAINT "announcement_poll_votes_announcementId_optionId_fkey" FOREIGN KEY ("announcementId", "optionId") REFERENCES "announcement_poll_options"("announcementId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_poll_votes" ADD CONSTRAINT "announcement_poll_votes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
