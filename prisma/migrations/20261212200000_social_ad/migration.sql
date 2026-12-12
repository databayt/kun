-- Additive: a paid Facebook boost per Facebook variant (kun#422).
CREATE TABLE "SocialAd" (
    "id" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "budgetCents" INTEGER NOT NULL,
    "days" INTEGER NOT NULL,
    "countries" TEXT[] DEFAULT ARRAY['SA']::TEXT[],
    "state" TEXT NOT NULL,
    "postId" TEXT,
    "campaignId" TEXT,
    "adSetId" TEXT,
    "adId" TEXT,
    "startAt" TIMESTAMP(3),
    "endAt" TIMESTAMP(3),
    "spentCents" INTEGER NOT NULL DEFAULT 0,
    "reach" INTEGER,
    "impressions" INTEGER,
    "plays" INTEGER,
    "numbersAt" TIMESTAMP(3),
    "error" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAd_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SocialAd_variantId_key" ON "SocialAd"("variantId");

CREATE INDEX "SocialAd_state_idx" ON "SocialAd"("state");

ALTER TABLE "SocialAd" ADD CONSTRAINT "SocialAd_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "SocialVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
