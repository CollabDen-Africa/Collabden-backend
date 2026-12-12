-- Subscription charges made before SUBSCRIPTION_PAYMENT existed were stored as ESCROW_DEBIT
-- with a "SUB-" reference (escrow funding uses "COLLAB-ESCROW-"). Kept in its own migration because
-- a new enum value can't be used in the transaction that adds it.
UPDATE "Transaction"
SET "type" = 'SUBSCRIPTION_PAYMENT'
WHERE "type" = 'ESCROW_DEBIT' AND "reference" LIKE 'SUB-%';
