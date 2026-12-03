-- CreateTable
CREATE TABLE "BrainProposal" (
    "id" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "department" TEXT,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "reason" TEXT,
    "appliedSha" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrainProposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BrainProposal_status_idx" ON "BrainProposal"("status");

-- CreateIndex
CREATE INDEX "BrainProposal_author_idx" ON "BrainProposal"("author");
