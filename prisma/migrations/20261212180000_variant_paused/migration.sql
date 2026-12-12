-- Additive: a person can hold a queued post back; the drain only reads 'scheduled'.
ALTER TYPE "VariantStatus" ADD VALUE IF NOT EXISTS 'paused';
