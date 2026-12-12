const adminFeedbackService = require("../services/adminFeedback.service");
const { parseQuery } = require("../../../schemas/query.schema");
const {
  adminFeedbackListQuerySchema,
  featureRequestListQuerySchema,
} = require("../../../schemas/feedback.schema");
const { sendValidationError } = require("../../../helpers/validationError");

const validationFailed = sendValidationError;

const listFeedbackController = async (req, res) => {
  try {
    const { data, errors } = parseQuery(adminFeedbackListQuerySchema, req.query);
    if (errors) return validationFailed(res, errors);

    const result = await adminFeedbackService.listFeedback(data);
    res.status(200).json({ data: result });
  } catch (error) {
    console.error("Error in listFeedbackController:", error.message);
    res.status(500).json({ error: error.message });
  }
};

const updateFeedbackController = async (req, res) => {
  try {
    const feedback = await adminFeedbackService.updateFeedback(req.params.id, req.body);
    res.status(200).json({ message: "Feedback updated successfully", data: feedback });
  } catch (error) {
    console.error("Error in updateFeedbackController:", error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
};

const listFeatureRequestsController = async (req, res) => {
  try {
    const { data, errors } = parseQuery(featureRequestListQuerySchema, req.query);
    if (errors) return validationFailed(res, errors);

    const result = await adminFeedbackService.listFeatureRequestsForAdmin(data);
    res.status(200).json({ data: result });
  } catch (error) {
    console.error("Error in listFeatureRequestsController:", error.message);
    res.status(500).json({ error: error.message });
  }
};

const updateFeatureRequestController = async (req, res) => {
  try {
    const featureRequest = await adminFeedbackService.updateFeatureRequest(req.params.id, req.body);
    res.status(200).json({ message: "Feature request updated successfully", data: featureRequest });
  } catch (error) {
    console.error("Error in updateFeatureRequestController:", error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
};

const deleteFeatureRequestController = async (req, res) => {
  try {
    await adminFeedbackService.deleteFeatureRequest(req.params.id);
    res.status(200).json({ message: "Feature request deleted successfully" });
  } catch (error) {
    console.error("Error in deleteFeatureRequestController:", error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
};

module.exports = {
  listFeedbackController,
  updateFeedbackController,
  listFeatureRequestsController,
  updateFeatureRequestController,
  deleteFeatureRequestController,
};
