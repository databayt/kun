-- AlterTable
ALTER TABLE "MachinePrompt" ADD COLUMN     "assumptions" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "category" TEXT,
ADD COLUMN     "formula" TEXT,
ADD COLUMN     "refined" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "repoNamed" TEXT,
ADD COLUMN     "sub" TEXT;

-- CreateIndex
CREATE INDEX "MachinePrompt_category_createdAt_idx" ON "MachinePrompt"("category", "createdAt");
