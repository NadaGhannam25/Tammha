-- QA 41: supervisor review of a task's files
ALTER TABLE "tasks" ADD COLUMN "reviewNote" TEXT;
ALTER TABLE "tasks" ADD COLUMN "reviewRequestedAt" TIMESTAMP(3);
ALTER TABLE "tasks" ADD COLUMN "reviewRequestedById" TEXT;
ALTER TABLE "tasks" ADD COLUMN "reviewApprovedAt" TIMESTAMP(3);
ALTER TABLE "attachments" ADD COLUMN "approvedAt" TIMESTAMP(3);
