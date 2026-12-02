-- CreateTable
CREATE TABLE "MachineNote" (
    "id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "hash" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "department" TEXT,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MachineNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MachineNote_path_key" ON "MachineNote"("path");

-- CreateIndex
CREATE INDEX "MachineNote_updatedAt_idx" ON "MachineNote"("updatedAt");
