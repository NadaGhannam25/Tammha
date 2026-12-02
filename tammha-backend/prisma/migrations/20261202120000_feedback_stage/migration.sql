-- QA review 40: supervisor notes on a whole project stage (additive only).
ALTER TABLE "feedbacks" ADD COLUMN "milestoneId" TEXT;

CREATE INDEX "feedbacks_milestoneId_idx" ON "feedbacks"("milestoneId");

ALTER TABLE "feedbacks" ADD CONSTRAINT "feedbacks_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "milestones"("id") ON DELETE CASCADE ON UPDATE CASCADE;
