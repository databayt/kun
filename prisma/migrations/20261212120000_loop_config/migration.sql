-- CreateTable
CREATE TABLE "LoopConfig" (
    "loop" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "config" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "LoopConfig_pkey" PRIMARY KEY ("loop")
);
