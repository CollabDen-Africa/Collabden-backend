const test = require("node:test");
const assert = require("node:assert/strict");
const { z } = require("zod");
const validateRequest = require("../src/middleware/validateRequest");
const { validationErrorBody } = require("../src/helpers/validationError");

test("validation body has the first message as error and keeps the list", () => {
  assert.deepEqual(validationErrorBody(["a", "b"]), { message: "Validation failed", error: "a", errors: ["a", "b"] });
});

test("validateRequest responds 400 with error and errors", () => {
  const schema = z.object({ name: z.string({ error: "Name is required" }), age: z.number({ error: "Age is required" }) });
  let status, body;
  const res = { status(code) { status = code; return this; }, json(b) { body = b; return this; } };
  validateRequest(schema)({ body: {} }, res, () => assert.fail("next should not run"));
  assert.equal(status, 400);
  assert.equal(body.error, "Name is required");
  assert.deepEqual(body.errors, ["Name is required", "Age is required"]);
});
