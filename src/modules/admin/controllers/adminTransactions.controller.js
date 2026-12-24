const { getTransactions, getTransactionById } = require("../services/adminTransactions.service");
const payments = require("../services/adminPayments.service");
const { sendError } = require("../../../helpers/appError");
const { auditContextFrom } = require("../../../helpers/adminAudit");

const getTransactionsController = async (req, res) => {
  try {
    const q = req.query;
    const data = await getTransactions({
      page: parseInt(q.page) || 1,
      limit: Math.min(100, parseInt(q.limit) || 10),
      search: q.search,
      type: q.type,
      status: q.status,
      dateStart: q.dateStart,
      dateEnd: q.dateEnd,
      userId: q.userId,
      projectId: q.projectId,
      flagged: q.flagged,
      sortBy: q.sortBy,
      sortOrder: q.sortOrder || "desc",
    });
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error, "Failed to fetch transactions");
  }
};

const getTransactionByIdController = async (req, res) => {
  try {
    res.status(200).json(await getTransactionById(req.params.id));
  } catch (error) {
    sendError(res, error, "Failed to fetch transaction details");
  }
};

const flagTransactionController = async (req, res) => {
  try {
    const transaction = await payments.flagTransaction(req.user.id, req.params.id, req.body || {}, auditContextFrom(req));
    res.status(200).json({ message: "Transaction flagged", transaction });
  } catch (error) {
    sendError(res, error, "Failed to flag transaction");
  }
};

const unflagTransactionController = async (req, res) => {
  try {
    const transaction = await payments.unflagTransaction(req.user.id, req.params.id, req.body || {}, auditContextFrom(req));
    res.status(200).json({ message: "Transaction unflagged", transaction });
  } catch (error) {
    sendError(res, error, "Failed to unflag transaction");
  }
};

module.exports = {
  getTransactionsController,
  getTransactionByIdController,
  flagTransactionController,
  unflagTransactionController,
};
