/**
 * The 400 body for a request that failed schema validation, shared by
 * validateRequest and every handler that validates query strings.
 * `error` is the first message, for clients that show a single line of text;
 * `errors` lists every message.
 *
 * @param {string[]} errors
 * @returns {{ message: string, error: string, errors: string[] }}
 */
const validationErrorBody = (errors) => ({
  message: "Validation failed",
  error: errors[0],
  errors,
});

/** Messages from a failed Zod safeParse result. */
const zodIssueMessages = (zodError) => zodError.issues.map((issue) => issue.message);

const sendValidationError = (res, errors) => res.status(400).json(validationErrorBody(errors));

module.exports = { validationErrorBody, zodIssueMessages, sendValidationError };
