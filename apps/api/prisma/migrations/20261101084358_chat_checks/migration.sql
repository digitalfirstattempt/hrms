-- Chat rules the API also enforces (T-812, D-TBD). Prisma cannot express CHECK constraints, so they live in SQL only.
-- 2000 is CHAT_MESSAGE_MAX in @fa/shared.
ALTER TABLE "chat_messages"
  ADD CONSTRAINT "chat_messages_body_check" CHECK (length(btrim("body")) > 0 AND length("body") <= 2000),
  ADD CONSTRAINT "chat_messages_not_self_check" CHECK ("recipientId" IS NULL OR "recipientId" <> "senderId"),
  -- Only a company channel message is ever archived: the Owner cannot read a direct one.
  ADD CONSTRAINT "chat_messages_archive_check" CHECK ("recipientId" IS NULL OR ("archivedAt" IS NULL AND "archivedById" IS NULL));
