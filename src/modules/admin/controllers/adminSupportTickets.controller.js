const { sendError } = require("../../../helpers/appError");
const supportTicketsService = require("../services/adminSupportTickets.service");

/**
 * Controller to list all support tickets with search, filtering, sorting, and pagination.
 */
const getSupportTicketsController = async (req, res) => {
  try {
    const result = await supportTicketsService.getSupportTickets({ ...req.query, viewerAdminId: req.user.id });
    res.status(200).json({
      message: "Support tickets retrieved successfully",
      data: result,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};

/**
 * Controller to retrieve a single support ticket by ID.
 */
const getSupportTicketByIdController = async (req, res) => {
  try {
    const { id } = req.params;
    const ticket = await supportTicketsService.getSupportTicketById(id);
    res.status(200).json({
      message: "Support ticket retrieved successfully",
      data: ticket,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};

/**
 * Controller to retrieve summary counts for the support tickets overview.
 */
const getSupportTicketsSummaryController = async (req, res) => {
  try {
    const summary = await supportTicketsService.getSupportTicketsSummary(req.user.id);
    res.status(200).json({
      message: "Support tickets summary retrieved successfully",
      data: summary,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};


const sendMessageController = async (req, res) => {
  try {
    const { id: ticketId } = req.params;
    const adminId = req.user.id;
    const { message, isInternal } = req.body;

    const result = await supportTicketsService.sendMessage(ticketId, adminId, {
      message,
      isInternal,
    });

    res.status(201).json({
      message: isInternal ? "Internal note added successfully" : "Response sent to user successfully",
      data: result,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};


const getConversationHistoryController = async (req, res) => {
  try {
    const { id: ticketId } = req.params;
    
    const history = await supportTicketsService.getConversationHistory(ticketId, {
      includeInternal: true, 
    });

    res.status(200).json({
      message: "Conversation history retrieved successfully",
      data: history,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};

const getSupportHistoryController = async (req, res) => {
  try {
    const result = await supportTicketsService.getSupportHistory(req.query);
    res.status(200).json({
      message: "Support history retrieved successfully",
      data: result,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};

const getResolutionRecordController = async (req, res) => {
  try {
    const { id } = req.params;
    const record = await supportTicketsService.getResolutionRecord(id);
    res.status(200).json({
      message: "Resolution record retrieved successfully",
      data: record,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};

const generateReportController = async (req, res) => {
  try {
    const report = await supportTicketsService.generateReport(req.query);
    res.status(200).json({
      message: "Support report generated successfully",
      data: report,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};


const getResponseResolutionMetricsController = async (req, res) => {
  try {
    const metrics = await supportTicketsService.getResponseResolutionMetrics(req.query);
    res.status(200).json({
      message: "Response and resolution metrics retrieved successfully",
      data: metrics,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};


const getSupportAuditHistoryController = async (req, res) => {
  try {
    const result = await supportTicketsService.getSupportAuditHistory(req.query);
    res.status(200).json({
      message: "Support audit history retrieved successfully",
      data: result,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};


const getTicketAuditHistoryController = async (req, res) => {
  try {
    const { id: ticketId } = req.params;
    const result = await supportTicketsService.getSupportAuditHistory({
      ...req.query,
      ticketId,
    });
    res.status(200).json({
      message: "Ticket audit history retrieved successfully",
      data: result,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};

const assignTicketController = async (req, res) => {
  try {
    const { id: ticketId } = req.params;
    const actingAdminId = req.user.id;
    const { assignedAdminId } = req.body;

    const result = await supportTicketsService.assignTicket(ticketId, actingAdminId, {
      assignedAdminId,
    });

    const isUnassigning = assignedAdminId === null;
    res.status(200).json({
      message: isUnassigning
        ? "Ticket unassigned successfully"
        : "Ticket assigned successfully",
      data: result,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};
const updateTicketStatusController = async (req, res) => {
  try {
    const { id: ticketId } = req.params;
    const actingAdminId = req.user.id;
    const { status, resolution } = req.body;

    const result = await supportTicketsService.updateTicketStatus(ticketId, actingAdminId, {
      status,
      resolution,
    });

    res.status(200).json({
      message: `Ticket status updated to ${status} successfully`,
      data: result,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};

const updateTicketCategoryController = async (req, res) => {
  try {
    const { id: ticketId } = req.params;
    const actingAdminId = req.user.id;
    const { category } = req.body;

    const result = await supportTicketsService.updateTicketCategory(ticketId, actingAdminId, {
      category,
    });

    res.status(200).json({
      message: `Ticket category updated to ${category} successfully`,
      data: result,
    });
  } catch (error) {
    return sendError(res, error, "Support ticket request failed");
  }
};

/** PATCH /:id/priority */
const updateTicketPriorityController = async (req, res) => {
  try {
    const ticket = await supportTicketsService.updateTicketPriority(req.params.id, req.user.id, req.body);
    res.status(200).json({ message: `Ticket priority updated to ${ticket.priority}`, data: ticket });
  } catch (error) {
    return sendError(res, error, "Failed to update ticket priority");
  }
};

/** GET /assignees */
const getSupportAssigneesController = async (req, res) => {
  try {
    const admins = await supportTicketsService.getSupportAssignees();
    res.status(200).json({ message: "Assignees retrieved successfully", data: admins });
  } catch (error) {
    return sendError(res, error, "Failed to load assignees");
  }
};

/** GET /audit-actions: the values accepted by the audit `action` filter. */
const getSupportAuditActionsController = (req, res) => {
  const { SUPPORT_AUDIT_ACTIONS } = require("../../../config/constants");
  res.status(200).json({ message: "Audit actions retrieved successfully", data: Object.values(SUPPORT_AUDIT_ACTIONS) });
};

module.exports = {
  updateTicketPriorityController,
  getSupportAssigneesController,
  getSupportAuditActionsController,
  getSupportTicketsController,
  getSupportTicketByIdController,
  getSupportTicketsSummaryController,
  sendMessageController,
  getConversationHistoryController,
  getSupportHistoryController,
  getResolutionRecordController,
  generateReportController,
  getResponseResolutionMetricsController,
  getSupportAuditHistoryController,
  getTicketAuditHistoryController,
  assignTicketController,
  updateTicketStatusController,
  updateTicketCategoryController,
};

