-- CreateTable
CREATE TABLE "MachinePrompt" (
    "id" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "raw" TEXT NOT NULL,
    "enhanced" TEXT NOT NULL DEFAULT '',
    "route" TEXT,
    "agent" TEXT,
    "lane" TEXT,
    "skills" TEXT[],
    "repo" TEXT,
    "outcome" TEXT NOT NULL,
    "score" DOUBLE PRECISION,
    "margin" DOUBLE PRECISION,
    "ms" INTEGER,
    "redactions" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MachinePrompt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MachinePrompt_hash_key" ON "MachinePrompt"("hash");

-- CreateIndex
CREATE INDEX "MachinePrompt_author_createdAt_idx" ON "MachinePrompt"("author", "createdAt");

-- CreateIndex
CREATE INDEX "MachinePrompt_department_createdAt_idx" ON "MachinePrompt"("department", "createdAt");

-- CreateIndex
CREATE INDEX "MachinePrompt_receivedAt_idx" ON "MachinePrompt"("receivedAt");
