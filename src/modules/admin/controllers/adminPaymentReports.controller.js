const {
  generatePaymentReport,
  getPaymentAuditHistory,
} = require("../services/adminPaymentReports.service");
const payments = require("../services/adminPayments.service");
const { sendError } = require("../../../helpers/appError");
const { auditContextFrom } = require("../../../helpers/adminAudit");

const getPaymentStatsController = async (req, res) => {
  try {
    res.status(200).json(await payments.getPaymentStats(req.query));
  } catch (error) {
    sendError(res, error, "Failed to fetch payment stats");
  }
};

const getTransactionTypesController = (req, res) => {
  res.status(200).json({ currency: "NGN", types: payments.getTransactionTypes() });
};

const manualPayoutController = async (req, res) => {
  try {
    const result = await payments.processManualPayout(
      req.user.id,
      { ...req.body, idempotencyKey: req.body.idempotencyKey || req.get("Idempotency-Key") },
      auditContextFrom(req)
    );
    res.status(result.duplicate ? 200 : 201).json({
      message: result.duplicate ? "This payout was already made" : "Wallet credited",
      ...result,
    });
  } catch (error) {
    sendError(res, error, "Failed to process manual payout");
  }
};

const generatePaymentReportController = async (req, res) => {
  try {
    const {
      dateStart,
      dateEnd,
      type,
      status,
      page,
      limit,
    } = req.query;

    const filters = {
      dateStart,
      dateEnd,
      type,
      status,
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 20,
    };

    const report = await generatePaymentReport(filters);
    res.status(200).json(report);
  } catch (error) {
    sendError(res, error, "Failed to generate payment report");
  }
};

const getPaymentAuditHistoryController = async (req, res) => {
  try {
    const {
      page,
      limit,
      search,
      adminId,
      dateStart,
      dateEnd,
    } = req.query;

    const filters = {
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 10,
      search,
      adminId,
      dateStart,
      dateEnd,
    };

    const auditLogs = await getPaymentAuditHistory(filters);
    res.status(200).json(auditLogs);
  } catch (error) {
    sendError(res, error, "Failed to fetch payment audit history");
  }
};

module.exports = {
  getPaymentStatsController,
  getTransactionTypesController,
  manualPayoutController,
  generatePaymentReportController,
  getPaymentAuditHistoryController,
};
