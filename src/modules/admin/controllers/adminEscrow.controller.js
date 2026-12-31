const {
  getEscrows,
  getEscrowById,
} = require("../services/adminEscrow.service");
const { sendError } = require("../../../helpers/appError");

const getEscrowsController = async (req, res) => {
  try {
    const {
      page,
      limit,
      search,
      status,
      dateStart,
      dateEnd,
      deadlineState,
      overdue,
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
      deadlineState,
      overdue,
      sortBy,
      sortOrder,
    };

    const data = await getEscrows(filters);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error, "Failed to fetch escrow records");
  }
};

const getEscrowByIdController = async (req, res) => {
  try {
    const { id } = req.params;
    const escrow = await getEscrowById(id);
    res.status(200).json(escrow);
  } catch (error) {
    sendError(res, error, "Failed to fetch escrow details");
  }
};

module.exports = {
  getEscrowsController,
  getEscrowByIdController,
};
