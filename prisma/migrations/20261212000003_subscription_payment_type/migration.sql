-- Subscription charges get their own transaction type instead of ESCROW_DEBIT.
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'SUBSCRIPTION_PAYMENT';
