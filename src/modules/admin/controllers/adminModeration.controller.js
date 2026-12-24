const moderation = require("../services/adminModeration.service");
const { sendError } = require("../../../helpers/appError");
const { auditContextFrom } = require("../../../helpers/adminAudit");

const handle = (fn, okMessage, status = 200, fallback = "Moderation request failed") => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(status).json({ message: okMessage, data });
  } catch (error) {
    return sendError(res, error, fallback);
  }
};

module.exports = {
  getReports: handle((req) => moderation.getReports(req.query, req.user.id), "Reports retrieved successfully"),
  getReportsSummary: handle((req) => moderation.getReportsSummary(req.user.id), "Reports summary retrieved successfully"),
  getReportById: handle((req) => moderation.getReportById(req.params.id), "Report retrieved successfully"),
  getAssignees: handle(() => moderation.getModerationAssignees(), "Assignees retrieved successfully"),
  assignReport: handle(
    (req) => moderation.assignReport(req.params.id, req.user.id, req.body, auditContextFrom(req)),
    "Report assignment updated"
  ),
  updateReportStatus: handle(
    (req) => moderation.updateReportStatus(req.params.id, req.user.id, req.body, auditContextFrom(req)),
    "Report status updated"
  ),
  takeReportAction: handle(
    (req) => moderation.takeReportAction(req.params.id, req.user.id, req.body, auditContextFrom(req)),
    "Moderation action applied"
  ),
  getAuditLogs: handle((req) => moderation.getModerationAuditLogs(req.query), "Moderation audit logs retrieved"),
};
