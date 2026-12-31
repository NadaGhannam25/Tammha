-- University e-mail verification: an account stays PENDING_VERIFICATION until its
-- university e-mail is verified. Existing verified accounts become ACTIVE (unchanged
-- access); existing accounts that never verified their e-mail stay pending.
CREATE TYPE "AccountStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE');

ALTER TABLE "users" ADD COLUMN "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE';

UPDATE "users"
SET "status" = 'PENDING_VERIFICATION'
WHERE "emailVerifiedAt" IS NULL
  AND "deletedAt" IS NULL
  AND "role" <> 'ADMIN';

CREATE INDEX "users_status_createdAt_idx" ON "users"("status", "createdAt");
