const feedbackService = require("../services/feedback.service");
const featureRequestService = require("../services/featureRequest.service");
const { parseQuery } = require("../../../schemas/query.schema");
const {
  myFeedbackQuerySchema,
  featureRequestListQuerySchema,
} = require("../../../schemas/feedback.schema");
const { sendValidationError } = require("../../../helpers/validationError");

const validationFailed = sendValidationError;

// ─── Feedback ───────────────────────────────────────────────────────────────

const submitFeedback = async (req, res) => {
  try {
    const feedback = await feedbackService.createFeedback(req.user.id, req.body);
    res.status(201).json({ message: "Thanks for your feedback!", feedback });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

const getMyFeedback = async (req, res) => {
  try {
    const { data, errors } = parseQuery(myFeedbackQuerySchema, req.query);
    if (errors) return validationFailed(res, errors);

    const result = await feedbackService.listMyFeedback(req.user.id, data);
    res.status(200).json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// ─── Feature requests ───────────────────────────────────────────────────────

const listFeatureRequests = async (req, res) => {
  try {
    const { data, errors } = parseQuery(featureRequestListQuerySchema, req.query);
    if (errors) return validationFailed(res, errors);

    const result = await featureRequestService.listFeatureRequests(req.user.id, data);
    res.status(200).json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

const getFeatureRequest = async (req, res) => {
  try {
    const featureRequest = await featureRequestService.getFeatureRequest(req.params.id, req.user.id);
    res.status(200).json({ featureRequest });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
};

const createFeatureRequest = async (req, res) => {
  try {
    const featureRequest = await featureRequestService.createFeatureRequest(req.user.id, req.body);
    res.status(201).json({ message: "Feature request posted.", featureRequest });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

const voteFeatureRequest = async (req, res) => {
  try {
    const result = await featureRequestService.voteFeatureRequest(req.params.id, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
};

const unvoteFeatureRequest = async (req, res) => {
  try {
    const result = await featureRequestService.unvoteFeatureRequest(req.params.id, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
};

module.exports = {
  submitFeedback,
  getMyFeedback,
  listFeatureRequests,
  getFeatureRequest,
  createFeatureRequest,
  voteFeatureRequest,
  unvoteFeatureRequest,
};
