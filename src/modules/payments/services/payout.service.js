const prisma = require("../../../config/prismaClient");
const { publishEvent } = require("../../../events/publisher");
const EVENT_TYPES = require("../../../events/eventTypes");
const walletService = require("./wallet.service");
const flutterwaveService = require("./flutterwave.service");
const { getPlatformPaymentSettings } = require("../../../services/platformSettings.service");

const WITHDRAWAL_HELD_STATUS = "PENDING_APPROVAL";

const startOfTodayWAT = (now = new Date()) => {
  // WAT is UTC+1 with no daylight saving.
  const wat = new Date(now.getTime() + 60 * 60 * 1000);
  wat.setUTCHours(0, 0, 0, 0);
  return new Date(wat.getTime() - 60 * 60 * 1000);
};

/**
 * Send a payout to Flutterwave for a withdrawal whose wallet debit and
 * PaymentRecord already exist. On failure the debit is reversed and both
 * records are marked FAILED, and an error is thrown.
 */
const initiateFlutterwavePayout = async ({ userId, amount, reference, transactionId, bankAccount }) => {
  try {
    await flutterwaveService.initiatePayout({
      accountNumber: bankAccount.accountNumber,
      bankCode: bankAccount.bankCode,
      amount,
      reference,
      narration: `CollabDen withdrawal to ${bankAccount.accountName}`,
    });
  } catch (error) {
    // Reverse the debit if Flutterwave payout fails to initiate
    await walletService.creditWallet(
      userId,
      amount,
      "WITHDRAWAL",
      `${reference}-REVERSAL`,
      "Withdrawal payout initiation failed — funds reversed",
      { originalReference: reference, error: error.message }
    );

    await prisma.paymentRecord.update({
      where: { txRef: reference },
      data: { status: "FAILED" },
    });

    if (transactionId) {
      await prisma.transaction.update({
        where: { id: transactionId },
        data: { status: "FAILED" },
      });
    }

    throw new Error("Withdrawal failed. Your funds have been returned to your wallet.");
  }

  await prisma.paymentRecord.update({ where: { txRef: reference }, data: { status: "PROCESSING" } });
};

/**
 * Request a withdrawal from wallet to a registered bank account.
 * Validates balance and the payment-settings limits (minimum, maximum, daily
 * limit), debits the wallet, and initiates the Flutterwave payout.
 * Above PlatformPaymentSettings.withdrawalApprovalThreshold the funds are
 * debited and held (PaymentRecord status PENDING_APPROVAL) until an admin
 * approves or declines the withdrawal.
 */
const requestWithdrawal = async (userId, bankAccountId, amount) => {
  // 1. Verify bank account belongs to user
  const bankAccount = await prisma.bankAccount.findUnique({
    where: { id: bankAccountId },
  });

  if (!bankAccount || bankAccount.isDeleted) {
    throw new Error("Bank account not found.");
  }
  if (bankAccount.userId !== userId) {
    throw new Error("Unauthorized: This bank account does not belong to you.");
  }

  // 2. Check wallet balance
  const wallet = await walletService.getOrCreateWallet(userId);
  if (Number(wallet.balance) < amount) {
    throw new Error("Insufficient wallet balance for this withdrawal.");
  }

  // 3. Limits from the admin payment settings
  const settings = await getPlatformPaymentSettings();
  const minAmount = Number(settings.minWithdrawalAmount ?? 1000);
  if (amount < minAmount) {
    throw new Error(`Minimum withdrawal amount is ₦${minAmount.toLocaleString()}.`);
  }
  if (settings.maxWithdrawalAmount !== null && amount > Number(settings.maxWithdrawalAmount)) {
    throw new Error(`Maximum withdrawal amount is ₦${Number(settings.maxWithdrawalAmount).toLocaleString()}.`);
  }
  if (settings.dailyWithdrawalLimit !== null) {
    const today = await prisma.paymentRecord.aggregate({
      where: {
        userId,
        type: "PAYOUT",
        status: { notIn: ["FAILED", "DECLINED"] },
        createdAt: { gte: startOfTodayWAT() },
      },
      _sum: { amount: true },
    });
    const usedToday = Number(today._sum.amount || 0);
    if (usedToday + amount > Number(settings.dailyWithdrawalLimit)) {
      throw new Error(
        `Daily withdrawal limit is ₦${Number(settings.dailyWithdrawalLimit).toLocaleString()}; you have ₦${Math.max(0, Number(settings.dailyWithdrawalLimit) - usedToday).toLocaleString()} left today.`
      );
    }
  }
  const needsApproval =
    settings.withdrawalApprovalThreshold !== null && amount > Number(settings.withdrawalApprovalThreshold);

  // 4. Generate reference and debit wallet
  const reference = flutterwaveService.generateTxRef("PAYOUT");

  const { transaction } = await walletService.debitWallet(
    userId,
    amount,
    "WITHDRAWAL",
    reference,
    `Withdrawal to ${bankAccount.bankName} - ${bankAccount.accountNumber}`,
    { bankAccountId, bankName: bankAccount.bankName }
  );

  // 5. Create payment record for payout tracking
  await prisma.paymentRecord.create({
    data: {
      userId,
      txRef: reference,
      amount,
      currency: "NGN",
      status: needsApproval ? WITHDRAWAL_HELD_STATUS : "PROCESSING",
      type: "PAYOUT",
      flutterwaveData: { bankAccountId, transactionId: transaction.id },
    },
  });

  // 6. Update transaction to PENDING (awaiting Flutterwave confirmation or admin approval)
  await prisma.transaction.update({
    where: { id: transaction.id },
    data: { status: "PENDING" },
  });

  const bankSummary = {
    bankName: bankAccount.bankName,
    accountNumber: bankAccount.accountNumber,
    accountName: bankAccount.accountName,
  };

  if (needsApproval) {
    return {
      message: "Withdrawal request submitted. Large withdrawals are reviewed by our team before they are paid.",
      reference,
      amount,
      status: WITHDRAWAL_HELD_STATUS,
      bankAccount: bankSummary,
    };
  }

  // 7. Initiate payout via Flutterwave
  await initiateFlutterwavePayout({ userId, amount, reference, transactionId: transaction.id, bankAccount });

  // 8. Publish event for notification
  await publishEvent(EVENT_TYPES.WITHDRAWAL_INITIATED, {
    userId,
    amount,
    bankName: bankAccount.bankName,
    accountNumber: bankAccount.accountNumber,
    reference,
  });

  return {
    message: "Withdrawal request submitted successfully. You will be notified once processed.",
    reference,
    amount,
    status: "PROCESSING",
    bankAccount: bankSummary,
  };
};

/**
 * Get withdrawal history for a user.
 */
const getWithdrawalHistory = async (userId, page = 1, limit = 20) => {
  const skip = (page - 1) * limit;

  const [withdrawals, total] = await Promise.all([
    prisma.paymentRecord.findMany({
      where: { userId, type: "PAYOUT" },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.paymentRecord.count({
      where: { userId, type: "PAYOUT" },
    }),
  ]);

  return {
    withdrawals,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
};

module.exports = { requestWithdrawal, getWithdrawalHistory, initiateFlutterwavePayout, WITHDRAWAL_HELD_STATUS };
