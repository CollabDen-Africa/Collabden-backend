const service = require("../services/adminDisputes.service");
const { sendError } = require("../../../helpers/appError");
const { auditContextFrom } = require("../../../helpers/adminAudit");

const getDisputesController = async (req, res) => {
  try {
    const data = await service.getDisputes(req.query, req.user.id);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error, "Failed to fetch disputes");
  }
};

const getDisputeByIdController = async (req, res) => {
  try {
    res.status(200).json(await service.getDisputeById(req.params.id));
  } catch (error) {
    sendError(res, error, "Failed to fetch dispute details");
  }
};

const getDisputeAssigneesController = async (req, res) => {
  try {
    res.status(200).json({ assignees: await service.getDisputeAssignees() });
  } catch (error) {
    sendError(res, error, "Failed to fetch assignees");
  }
};

const assignDisputeController = async (req, res) => {
  try {
    const targetAdminId = req.body.adminId || null;
    const dispute = await service.assignDispute(req.user.id, req.params.id, targetAdminId, auditContextFrom(req));
    res.status(200).json({
      message: targetAdminId ? "Dispute assigned successfully" : "Dispute unassigned successfully",
      dispute,
    });
  } catch (error) {
    sendError(res, error, "Failed to assign dispute");
  }
};

const updateDisputeStatusController = async (req, res) => {
  try {
    const dispute = await service.updateDisputeStatus(req.user.id, req.params.id, req.body, auditContextFrom(req));
    res.status(200).json({ message: "Dispute status updated successfully", dispute });
  } catch (error) {
    sendError(res, error, "Failed to update dispute status");
  }
};

const addDisputeNoteController = async (req, res) => {
  try {
    const note = await service.addDisputeNote(req.user.id, req.params.id, req.body.content, auditContextFrom(req));
    res.status(201).json(note);
  } catch (error) {
    sendError(res, error, "Failed to add dispute note");
  }
};

const getDisputeNotesController = async (req, res) => {
  try {
    res.status(200).json(await service.getDisputeNotes(req.params.id, req.query));
  } catch (error) {
    sendError(res, error, "Failed to fetch dispute notes");
  }
};

const sendDisputeMessageController = async (req, res) => {
  try {
    const message = await service.sendDisputeMessage(req.user.id, req.params.id, req.body, auditContextFrom(req));
    res.status(201).json(message);
  } catch (error) {
    sendError(res, error, "Failed to send dispute message");
  }
};

const getDisputeMessagesController = async (req, res) => {
  try {
    res.status(200).json(await service.getDisputeMessages(req.params.id, req.query));
  } catch (error) {
    sendError(res, error, "Failed to fetch dispute messages");
  }
};

const requestDisputeEvidenceController = async (req, res) => {
  try {
    const data = await service.requestDisputeEvidence(req.user.id, req.params.id, req.body, auditContextFrom(req));
    res.status(201).json(data);
  } catch (error) {
    sendError(res, error, "Failed to request evidence");
  }
};

const getDisputeEvidenceRequestsController = async (req, res) => {
  try {
    res.status(200).json(await service.getDisputeEvidenceRequests(req.params.id, req.query));
  } catch (error) {
    sendError(res, error, "Failed to fetch evidence requests");
  }
};

const recordDisputeDecisionController = async (req, res) => {
  try {
    const result = await service.recordDisputeDecision(req.user.id, req.params.id, req.body, auditContextFrom(req));
    res.status(201).json({ message: "Dispute decision recorded successfully", ...result });
  } catch (error) {
    sendError(res, error, "Failed to record dispute decision");
  }
};

const getDisputeAuditLogsController = async (req, res) => {
  try {
    res.status(200).json(await service.getDisputeAuditLogs(req.params.id, req.query));
  } catch (error) {
    sendError(res, error, "Failed to fetch audit logs");
  }
};

module.exports = {
  getDisputesController,
  getDisputeByIdController,
  getDisputeAssigneesController,
  assignDisputeController,
  updateDisputeStatusController,
  addDisputeNoteController,
  getDisputeNotesController,
  sendDisputeMessageController,
  getDisputeMessagesController,
  requestDisputeEvidenceController,
  getDisputeEvidenceRequestsController,
  recordDisputeDecisionController,
  getDisputeAuditLogsController,
};
