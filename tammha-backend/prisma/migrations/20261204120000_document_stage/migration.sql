-- QA 42: the project stage of a file
ALTER TABLE "documents" ADD COLUMN "milestoneId" TEXT;
CREATE INDEX "documents_milestoneId_idx" ON "documents"("milestoneId");
ALTER TABLE "documents" ADD CONSTRAINT "documents_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "milestones"("id") ON DELETE SET NULL ON UPDATE CASCADE;
