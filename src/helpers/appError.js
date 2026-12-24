/**
 * Errors with an HTTP status and a stable machine-readable code.
 *
 * Every admin controller answers a failure with
 *   { error: <human message>, message: <human message>, code: <STABLE_CODE> }
 * and the matching status (400 validation, 403 permission, 404 missing,
 * 409 conflict). The frontend branches on `code`, never on the message text.
 */
class AppError extends Error {
  constructor(status, code, message, extra = undefined) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    if (extra) this.extra = extra;
  }
}

const badRequest = (message, code = "BAD_REQUEST", extra) => new AppError(400, code, message, extra);
const forbidden = (message = "You do not have permission for this action", code = "FORBIDDEN") =>
  new AppError(403, code, message);
const notFound = (message = "Not found", code = "NOT_FOUND") => new AppError(404, code, message);
const conflict = (message, code = "CONFLICT", extra) => new AppError(409, code, message, extra);

/** The JSON body for an AppError. */
const errorBody = (err) => ({
  error: err.message,
  message: err.message,
  code: err.code,
  ...(err.extra || {}),
});

/**
 * Answer a failed request. AppErrors (and errors carrying a numeric
 * `status`) keep their status; anything else is logged and becomes a generic
 * 500 so internal details never reach the client.
 */
const sendError = (res, err, fallbackMessage = "Something went wrong") => {
  if (err instanceof AppError) {
    return res.status(err.status).json(errorBody(err));
  }
  const status = Number(err?.status || err?.statusCode);
  if (status >= 400 && status < 500) {
    return res.status(status).json({ error: err.message, message: err.message, code: err.code || "REQUEST_FAILED" });
  }
  console.error(fallbackMessage, err);
  return res.status(500).json({ error: fallbackMessage, message: fallbackMessage, code: "INTERNAL_ERROR" });
};

module.exports = { AppError, badRequest, forbidden, notFound, conflict, errorBody, sendError };
