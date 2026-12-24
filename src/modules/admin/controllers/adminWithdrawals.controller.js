const {
  getWithdrawals,
  getWithdrawalById,
  getSubscriptionPayments,
  getSubscriptionPaymentById,
} = require("../services/adminWithdrawals.service");
const payments = require("../services/adminPayments.service");
const { sendError } = require("../../../helpers/appError");
const { auditContextFrom } = require("../../../helpers/adminAudit");

const approveWithdrawalController = async (req, res) => {
  try {
    const withdrawal = await payments.approveWithdrawal(req.user.id, req.params.id, req.body || {}, auditContextFrom(req));
    res.status(200).json({ message: "Withdrawal approved and sent for payout", withdrawal });
  } catch (error) {
    sendError(res, error, "Failed to approve withdrawal");
  }
};

const declineWithdrawalController = async (req, res) => {
  try {
    const withdrawal = await payments.declineWithdrawal(req.user.id, req.params.id, req.body || {}, auditContextFrom(req));
    res.status(200).json({ message: "Withdrawal declined and funds returned", withdrawal });
  } catch (error) {
    sendError(res, error, "Failed to decline withdrawal");
  }
};

const getWithdrawalsController = async (req, res) => {
  try {
    const {
      page,
      limit,
      search,
      status,
      dateStart,
      dateEnd,
      sortBy,
      sortOrder,
    } = req.query;

    const filters = {
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 10,
      search,
      status,
      dateStart,
      dateEnd,
      sortBy,
      sortOrder,
    };

    const data = await getWithdrawals(filters);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error, "Failed to fetch withdrawals");
  }
};

const getWithdrawalByIdController = async (req, res) => {
  try {
    const { id } = req.params;
    const withdrawal = await getWithdrawalById(id);
    res.status(200).json(withdrawal);
  } catch (error) {
    sendError(res, error, "Failed to fetch withdrawal details");
  }
};

const getSubscriptionPaymentsController = async (req, res) => {
  try {
    const {
      page,
      limit,
      search,
      status,
      tier,
      billingCycle,
      dateStart,
      dateEnd,
      sortBy,
      sortOrder,
    } = req.query;

    const filters = {
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 10,
      search,
      status,
      tier,
      billingCycle,
      dateStart,
      dateEnd,
      sortBy,
      sortOrder,
    };

    const data = await getSubscriptionPayments(filters);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error, "Failed to fetch subscription payments");
  }
};

const getSubscriptionPaymentByIdController = async (req, res) => {
  try {
    const { id } = req.params;
    const invoice = await getSubscriptionPaymentById(id);
    res.status(200).json(invoice);
  } catch (error) {
    sendError(res, error, "Failed to fetch subscription payment details");
  }
};

module.exports = {
  approveWithdrawalController,
  declineWithdrawalController,
  getWithdrawalsController,
  getWithdrawalByIdController,
  getSubscriptionPaymentsController,
  getSubscriptionPaymentByIdController,
};
