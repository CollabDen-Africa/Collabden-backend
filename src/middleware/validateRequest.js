const { sendValidationError, zodIssueMessages } = require("../helpers/validationError");

const validateRequest = (schema) => {
  return (req, res, next) => {
    const result = schema.safeParse(req.body ?? {});

    if (!result.success) {
      return sendValidationError(res, zodIssueMessages(result.error));
    }

    req.body = result.data;
    next();
  };
};

module.exports = validateRequest;
