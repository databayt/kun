-- CreateTable
CREATE TABLE "MachineDay" (
    "login" TEXT NOT NULL,
    "day" TEXT NOT NULL,

    CONSTRAINT "MachineDay_pkey" PRIMARY KEY ("login","day")
);

-- CreateIndex
CREATE INDEX "MachineDay_day_idx" ON "MachineDay"("day");
