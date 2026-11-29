-- Add optimistic concurrency version, approver decision file columns,
-- and post-decision comments + attachments tables.

ALTER TABLE "Booking"
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "decisionFile" BYTEA,
  ADD COLUMN IF NOT EXISTS "decisionFileName" TEXT,
  ADD COLUMN IF NOT EXISTS "decisionFileMime" TEXT,
  ADD COLUMN IF NOT EXISTS "decisionFileSize" INTEGER;

CREATE TABLE IF NOT EXISTS "BookingComment" (
  "id" TEXT NOT NULL,
  "bookingId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "authorRole" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "BookingComment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BookingComment_bookingId_fkey"
    FOREIGN KEY ("bookingId") REFERENCES "Booking"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BookingComment_authorId_fkey"
    FOREIGN KEY ("authorId") REFERENCES "AppUser"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "BookingComment_bookingId_createdAt_idx"
  ON "BookingComment"("bookingId", "createdAt");

CREATE TABLE IF NOT EXISTS "BookingCommentAttachment" (
  "id" TEXT NOT NULL,
  "commentId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "data" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "BookingCommentAttachment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BookingCommentAttachment_commentId_fkey"
    FOREIGN KEY ("commentId") REFERENCES "BookingComment"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "BookingCommentAttachment_commentId_idx"
  ON "BookingCommentAttachment"("commentId");
