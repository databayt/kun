-- CreateTable
CREATE TABLE "MachineRequest" (
    "id" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "workspace" TEXT,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "note" TEXT,
    "decidedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "MachineRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MachineRequest_login_type_workspace_status_idx" ON "MachineRequest"("login", "type", "workspace", "status");

-- CreateIndex
CREATE INDEX "MachineRequest_status_idx" ON "MachineRequest"("status");
