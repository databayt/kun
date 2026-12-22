-- Additive: one row per school, lane and touch, so two computers cannot send the same touch.
CREATE TABLE "SalesSend" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "lane" TEXT NOT NULL,
    "touch" INTEGER NOT NULL,
    "wave" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "machineId" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),
    "note" TEXT,

    CONSTRAINT "SalesSend_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SalesSend_companyId_lane_touch_key" ON "SalesSend"("companyId", "lane", "touch");

CREATE INDEX "SalesSend_status_claimedAt_idx" ON "SalesSend"("status", "claimedAt");

CREATE INDEX "SalesSend_claimedAt_idx" ON "SalesSend"("claimedAt");
