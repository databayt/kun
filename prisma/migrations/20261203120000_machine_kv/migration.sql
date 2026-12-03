-- CreateTable
CREATE TABLE "MachineKv" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "MachineKv_pkey" PRIMARY KEY ("key")
);
