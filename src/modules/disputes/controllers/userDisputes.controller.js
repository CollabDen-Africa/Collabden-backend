const service = require("../services/userDisputes.service");
const { sendError } = require("../../../helpers/appError");

const listMyDisputes = async (req, res) => {
  try {
    res.status(200).json(await service.listMyDisputes(req.user.id, req.query));
  } catch (error) {
    sendError(res, error, "Failed to fetch disputes");
  }
};

const getMyDispute = async (req, res) => {
  try {
    res.status(200).json(await service.getMyDispute(req.params.id, req.user.id));
  } catch (error) {
    sendError(res, error, "Failed to fetch dispute");
  }
};

const getMyDisputeMessages = async (req, res) => {
  try {
    res.status(200).json(await service.getMyDisputeMessages(req.params.id, req.user.id, req.query));
  } catch (error) {
    sendError(res, error, "Failed to fetch messages");
  }
};

const sendMyDisputeMessage = async (req, res) => {
  try {
    res.status(201).json(await service.sendMyDisputeMessage(req.params.id, req.user.id, req.body));
  } catch (error) {
    sendError(res, error, "Failed to send message");
  }
};

const submitEvidence = async (req, res) => {
  try {
    const result = await service.submitEvidence(req.params.id, req.user.id, req.body || {}, req.file);
    res.status(201).json(result);
  } catch (error) {
    sendError(res, error, "Failed to submit evidence");
  }
};

module.exports = { listMyDisputes, getMyDispute, getMyDisputeMessages, sendMyDisputeMessage, submitEvidence };
