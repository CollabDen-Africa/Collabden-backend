const swaggerJsdoc = require("swagger-jsdoc");

const options = {
  definition: {
    openapi: "3.0.0",
    info: {
      title: "Collabden API",
      version: "1.0.0",
      description: [
        "API documentation for the Collabden backend project.",
        "",
        "**Errors.** Failed requests return JSON with an `error` string that can be shown to the user as is.",
        "Request validation failures (body or query string) return `400` with the `ValidationError` shape:",
        "`{ message: \"Validation failed\", error: \"<first message>\", errors: [\"<every message>\"] }`.",
        "Other errors (`400`, `401`, `403`, `404`, `409`, `500`) return `{ error: \"<message>\" }`.",
      ].join("\n"),
      contact: {
        name: "CollabDen Africa",
        url: "https://github.com/CollabDen-Africa",
      },
    },
    servers: [
      {
        url: "http://localhost:5050",
        description: "Development server",
      },
      {
        url: "https://collabden-backend.onrender.com", // Example production URL, adjust as needed
        description: "Production server",
      },
    ],
    components: {
      schemas: {
        ValidationError: {
          type: "object",
          description: "Body of a 400 when the request body or query string fails validation.",
          properties: {
            message: { type: "string", example: "Validation failed" },
            error: {
              type: "string",
              description: "The first validation message, ready to show to the user.",
              example: "Minimum escrow amount is ₦1,000",
            },
            errors: {
              type: "array",
              items: { type: "string" },
              description: "Every validation message.",
              example: ["Minimum escrow amount is ₦1,000", "At least one milestone is required"],
            },
          },
        },
        Error: {
          type: "object",
          properties: {
            error: { type: "string", example: "Project not found." },
          },
        },
      },
      responses: {
        ValidationFailed: {
          description: "Validation failed",
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/ValidationError" } },
          },
        },
      },
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "Collabden application JWT. User tokens authorize user endpoints; admin tokens authorize admin endpoints only. Use `Authorization: Bearer <token>`.",
        },
      },
    },
  },
  apis: ["./src/modules/*/routes/*.js", "./src/routes/*.js", "./src/app.js"], // paths to files containing OpenAPI definitions
};

const swaggerSpec = swaggerJsdoc(options);

module.exports = swaggerSpec;
