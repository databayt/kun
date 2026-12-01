-- AlterTable
ALTER TABLE "Machine" ADD COLUMN     "department" TEXT,
ADD COLUMN     "departments" JSONB,
ADD COLUMN     "github" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Machine_github_key" ON "Machine"("github");
