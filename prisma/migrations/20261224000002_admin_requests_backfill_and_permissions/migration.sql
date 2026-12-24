-- 1. Link existing escrow transactions to their project, escrow and milestone (P3/P4).
--    ESCROW_DEBIT metadata: { escrowId, projectId }
--    ESCROW_CREDIT metadata: { escrowId, milestoneId, projectName, isAutoReleased }
UPDATE "Transaction" t
SET "escrowId" = t.metadata->>'escrowId'
WHERE t."escrowId" IS NULL
  AND t.type IN ('ESCROW_DEBIT', 'ESCROW_CREDIT')
  AND t.metadata->>'escrowId' IS NOT NULL
  AND EXISTS (SELECT 1 FROM "Escrow" e WHERE e.id = t.metadata->>'escrowId');

UPDATE "Transaction" t
SET "milestoneId" = t.metadata->>'milestoneId'
WHERE t."milestoneId" IS NULL
  AND t.metadata->>'milestoneId' IS NOT NULL
  AND EXISTS (SELECT 1 FROM "EscrowMilestone" m WHERE m.id = t.metadata->>'milestoneId');

UPDATE "Transaction" t
SET "projectId" = e."projectId"
FROM "Escrow" e
WHERE t."projectId" IS NULL
  AND t."escrowId" = e.id;

-- 2. Existing disputes stored no milestone id, so only the amount can be backfilled:
--    copy it from the transaction whose reference matches the dispute's transactionId.
UPDATE "Dispute" d
SET amount = t.amount
FROM "Transaction" t
WHERE d.amount IS NULL
  AND d."transactionId" IS NOT NULL
  AND t.reference = d."transactionId";

-- 3. New permissions, seeded into the roles that need them (roles store permissions as strings).
--    SUPER_ADMIN bypasses permission checks, but gets them too so the role screen shows them.
DO $$
BEGIN
  IF to_regclass('"AdminRoleConfig"') IS NOT NULL THEN
    INSERT INTO "AdminRoleConfig" ("id", "role", "permissions", "modules", "createdAt", "updatedAt")
    VALUES
      (gen_random_uuid()::text, 'SUPER_ADMIN',
         ARRAY['disputes.decide', 'payments.payout', 'moderation.view', 'moderation.manage'], ARRAY[]::text[], NOW(), NOW()),
      (gen_random_uuid()::text, 'FINANCE_ADMIN',
         ARRAY['disputes.decide', 'payments.payout'], ARRAY[]::text[], NOW(), NOW()),
      (gen_random_uuid()::text, 'MARKETPLACE_MODERATOR',
         ARRAY['moderation.view', 'moderation.manage'], ARRAY[]::text[], NOW(), NOW()),
      (gen_random_uuid()::text, 'SUPPORT_ADMIN',
         ARRAY['moderation.view'], ARRAY[]::text[], NOW(), NOW())
    ON CONFLICT ("role") DO UPDATE
    SET "permissions" = ARRAY(
          SELECT DISTINCT p FROM unnest("AdminRoleConfig"."permissions" || EXCLUDED."permissions") AS p
        ),
        "updatedAt" = NOW();
  END IF;
END $$;
