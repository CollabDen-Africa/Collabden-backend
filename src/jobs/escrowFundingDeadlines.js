const { processEscrowFundingDeadlines } = require("../modules/escrow/services/fundingDeadline.service");

// Check interval: 1 hour (in milliseconds)
const CHECK_INTERVAL_MS = 60 * 60 * 1000;

const runCheck = async (label) => {
  try {
    const count = await processEscrowFundingDeadlines();
    if (count > 0) {
      console.log(`[Escrow Funding Deadlines] ${label}: ${count} funding reminder(s) sent.`);
    }
  } catch (error) {
    console.error(`[Escrow Funding Deadlines] ${label} failed:`, error.message);
  }
};

/**
 * Initialize the escrow funding deadline reminder scheduler.
 * Runs every hour to remind project owners when an unfunded escrow's funding
 * deadline is approaching or has passed (each reminder is sent once per deadline).
 */
const initEscrowFundingDeadlineReminders = () => {
  console.log("[Escrow Funding Deadlines] Scheduler initialized. Checking every 60 minutes.");

  // Initial check shortly after startup, offset from the project deadline check
  setTimeout(() => runCheck("Initial check"), 50_000);

  setInterval(() => runCheck("Scheduled check"), CHECK_INTERVAL_MS);
};

module.exports = { initEscrowFundingDeadlineReminders };
