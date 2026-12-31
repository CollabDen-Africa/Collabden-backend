require("dotenv").config();
const express = require("express");
const http = require("http");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const swaggerUi = require("swagger-ui-express");
const { AppError, errorBody } = require("./helpers/appError");
const swaggerSpec = require("./config/swagger");
const { initWebSocket } = require("./config/websocket");
const { initSubscribers } = require("./events/subscriber");
require("./jobs/exportQueue"); // Initialize BullMQ export worker
const userRoutes = require("./modules/users/routes/index");
const projectRoutes = require("./modules/projects/routes/projects.route");
const dashboardRoutes = require("./modules/dashboard/routes/dashboard.route");
const notificationRoutes = require("./modules/notifications/routes/notification.route");
const messagingRoutes = require("./modules/messaging/routes/messaging.route");
const agreementRoutes = require("./routes/agreements");
const waitlistRoutes = require("./routes/waitlist.route");
const paymentRoutes = require("./modules/payments/routes/payment.route");
const escrowRoutes = require("./modules/escrow/routes/escrow.route");
const { initEscrowAutoRelease } = require("./jobs/escrowAutoRelease");
const { initProjectDeadlineReminders } = require("./jobs/projectDeadlines");
const { initEscrowFundingDeadlineReminders } = require("./jobs/escrowFundingDeadlines");
const subscriptionRoutes = require("./modules/subscriptions/routes/subscription.route");
const notificationSettingRoutes = require("./modules/notifications/routes/notificationSetting.route");
const adminAuthRoutes = require("./modules/admin/routes/adminAuth.route");
const adminBootstrapRoutes = require("./modules/admin/routes/adminBootstrap.route");
const adminUsersRoutes = require("./modules/admin/routes/adminUsers.route");
const adminPermissionsRoutes = require("./modules/admin/routes/adminPermissions.route");
const adminProjectsRoutes = require("./modules/admin/routes/adminProjects.route");
const adminMarketplaceRoutes = require("./modules/admin/routes/adminMarketplace.route");
const adminAgreementsRoutes = require("./modules/admin/routes/adminAgreements.route");
const adminTransactionsRoutes = require("./modules/admin/routes/adminTransactions.route");
const adminEscrowRoutes = require("./modules/admin/routes/adminEscrow.route");
const adminDisputesRoutes = require("./modules/admin/routes/adminDisputes.route");
const adminWithdrawalsRoutes = require("./modules/admin/routes/adminWithdrawals.route");
const adminPaymentReportsRoutes = require("./modules/admin/routes/adminPaymentReports.route");
const adminVerificationRoutes = require("./modules/admin/routes/adminVerification.route");
const adminSubscriptionsRoutes = require("./modules/admin/routes/adminSubscriptions.route");
const adminSupportTicketsRoutes = require("./modules/admin/routes/adminSupportTickets.route");
const adminSettingsRoutes = require("./modules/admin/routes/adminSettings.route");
const adminFeedbackRoutes = require("./modules/admin/routes/adminFeedback.route");
const feedbackRoutes = require("./modules/feedback/routes/feedback.route");
const userDisputesRoutes = require("./modules/disputes/routes/userDisputes.route");
const userReportsRoutes = require("./modules/users/routes/reports.route");
const adminModerationRoutes = require("./modules/admin/routes/adminModeration.route");
const featureRequestRoutes = require("./modules/feedback/routes/featureRequest.route");
const configRoutes = require("./modules/config/routes/config.route");
const path = require("path");
const app = express();
app.use(express.static(path.join(__dirname, "../public")));
const server = http.createServer(app);

app.use(
  cors({
    origin: ["http://localhost:3000", process.env.CORS_ORIGIN].filter(Boolean),
    credentials: true,
  })
);
app.use(
  express.json({
    verify: (req, res, buf) => {
      if (req.originalUrl.includes("/webhook")) {
        req.rawBody = buf;
      }
    },
  })
);
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.get("/", (req, res) => {
  res.json({ message: "Collabden API is running" });
});

app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

app.use("/api/v1/user", userRoutes);
app.use("/api/v1/projects", projectRoutes);
app.use("/api/v1/projects", agreementRoutes);
app.use("/api/v1/dashboard", dashboardRoutes);
app.use("/api/v1/notifications", notificationRoutes);
app.use("/api/v1/notification-settings", notificationSettingRoutes);
app.use("/api/v1/messaging", messagingRoutes);
app.use("/api/v1/waitlist", waitlistRoutes);
app.use("/api/v1/payments", paymentRoutes);
app.use("/api/v1/projects", escrowRoutes);
app.use("/api/v1/subscriptions", subscriptionRoutes);
app.use("/api/v1/feedback", feedbackRoutes);
app.use("/api/v1/disputes", userDisputesRoutes);
app.use("/api/v1/reports", userReportsRoutes);
app.use("/api/v1/feature-requests", featureRequestRoutes);
app.use("/api/v1/config", configRoutes);
app.use("/api/v1/admin/auth", adminAuthRoutes);
app.use("/api/v1/admin/bootstrap", adminBootstrapRoutes);
app.use("/api/v1/admin/users", adminUsersRoutes);
app.use("/api/v1/admin/permissions", adminPermissionsRoutes);
app.use("/api/v1/admin/projects", adminProjectsRoutes);
app.use("/api/v1/admin/marketplace", adminMarketplaceRoutes);
app.use("/api/v1/admin/agreements", adminAgreementsRoutes);
app.use("/api/v1/admin/transactions", adminTransactionsRoutes);
app.use("/api/v1/admin/escrow", adminEscrowRoutes);
app.use("/api/v1/admin/disputes", adminDisputesRoutes);
app.use("/api/v1/admin/finance", adminWithdrawalsRoutes);
app.use("/api/v1/admin/payments", adminPaymentReportsRoutes);
app.use("/api/v1/admin/verification", adminVerificationRoutes);
app.use("/api/v1/admin/subscriptions", adminSubscriptionsRoutes);
app.use("/api/v1/admin/support-tickets", adminSupportTicketsRoutes);
app.use("/api/v1/admin/settings", adminSettingsRoutes);
app.use("/api/v1/admin/feedback", adminFeedbackRoutes);
app.use("/api/v1/admin/moderation", adminModerationRoutes);

const multer = require("multer");
app.use((err, req, res, next) => {
  // Handle JSON parsing errors from express.json()
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ message: "Invalid JSON payload format." });
  }

  if (err instanceof AppError) {
    return res.status(err.status).json(errorBody(err));
  }

  if (err instanceof multer.MulterError) {
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return res.status(status).json({ error: err.message, code: err.code });
  }

  console.error(err.stack);
  res.status(500).json({ error: "Something went wrong", message: "Something went wrong", code: "INTERNAL_ERROR" });
});

// Initialize WebSocket server (attaches to the HTTP server)
initWebSocket(server);

// Initialize Redis event subscribers
initSubscribers();

// Initialize escrow auto-release scheduler
initEscrowAutoRelease();

// Initialize project deadline reminder scheduler
initProjectDeadlineReminders();
initEscrowFundingDeadlineReminders();

const PORT = process.env.PORT || 5050;
server.listen(PORT, () => {
  console.log(`Collabden server running on port ${PORT}`);
});

module.exports = app;
// Trigger restart 2
