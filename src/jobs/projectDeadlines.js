const { processProjectDeadlines } = require("../modules/projects/services/projectDeadline.service");

// Check interval: 1 hour (in milliseconds)
const CHECK_INTERVAL_MS = 60 * 60 * 1000;

const runCheck = async (label) => {
  try {
    const count = await processProjectDeadlines();
    if (count > 0) {
      console.log(`[Project Deadlines] ${label}: ${count} deadline reminder(s) sent.`);
    }
  } catch (error) {
    console.error(`[Project Deadlines] ${label} failed:`, error.message);
  }
};

/**
 * Initialize the project deadline reminder scheduler.
 * Runs every hour to notify project members when a deadline is approaching
 * or has passed (each reminder is sent once per deadline).
 */
const initProjectDeadlineReminders = () => {
  console.log("[Project Deadlines] Scheduler initialized. Checking every 60 minutes.");

  // Initial check shortly after startup, once the app has fully initialized
  setTimeout(() => runCheck("Initial check"), 45_000);

  setInterval(() => runCheck("Scheduled check"), CHECK_INTERVAL_MS);
};

module.exports = { initProjectDeadlineReminders };
