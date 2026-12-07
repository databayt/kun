-- CreateTable
CREATE TABLE "FrontSpend" (
    "key" TEXT NOT NULL,
    "microUsd" INTEGER NOT NULL DEFAULT 0,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FrontSpend_pkey" PRIMARY KEY ("key")
);
