const { publisherClient } = require("../config/redis");

// If Redis is slow or down, let the request through rather than block users.
const REDIS_TIMEOUT_MS = 500;

const withTimeout = (promise) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("Rate limit check timed out")), REDIS_TIMEOUT_MS)),
  ]);

/**
 * Fixed-window counter in Redis. Calls next() unless the key is over `max`, in which
 * case it answers 429. Fails open if Redis is slow or down.
 */
const applyLimit = async (key, { name, max, windowSeconds }, res, next) => {
  try {
    const [[, count], [, ttl]] = await withTimeout(
      publisherClient.multi().incr(key).ttl(key).exec()
    );

    // First hit in the window (or a key left without expiry) starts the window.
    if (count === 1 || ttl === -1) {
      await withTimeout(publisherClient.expire(key, windowSeconds));
    }

    if (count > max) {
      const retryAfter = ttl > 0 ? ttl : windowSeconds;
      res.set("Retry-After", String(retryAfter));
      return res.status(429).json({
        error: "Too many requests. Please try again later.",
        code: "RATE_LIMITED",
        retryAfter,
      });
    }
  } catch (error) {
    console.error(`[RateLimit] ${name} check failed, allowing request:`, error.message);
  }

  return next();
};

/**
 * Per-user fixed-window rate limiter backed by Redis. Must run after authMiddleware.
 * Routes that share a `name` share one budget.
 *
 * @param {{ name: string, max: number, windowSeconds: number }} options
 */
const rateLimitPerUser = (options) => async (req, res, next) => {
  const userId = req.user?.id;
  if (!userId) return next();
  return applyLimit(`ratelimit:${options.name}:${userId}`, options, res, next);
};

/**
 * Per-IP fixed-window rate limiter for unauthenticated routes. Behind a proxy that
 * Express doesn't trust, every request shares the proxy's IP, so the budget is global.
 *
 * @param {{ name: string, max: number, windowSeconds: number }} options
 */
const rateLimitPerIp = (options) => async (req, res, next) => {
  const ip = req.ip || req.socket?.remoteAddress || "unknown";
  return applyLimit(`ratelimit:${options.name}:ip:${ip}`, options, res, next);
};

module.exports = { rateLimitPerUser, rateLimitPerIp };
