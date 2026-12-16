const crypto = require("node:crypto");
const env = require("../config/env");

const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function safeTokenEquals(provided, expected) {
  const hashA = crypto.createHash("sha256").update(String(provided)).digest();
  const hashB = crypto.createHash("sha256").update(String(expected)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Protects Prometheus /metrics scraping endpoint:
 * - If METRICS_TOKEN is configured, requires Authorization: Bearer <METRICS_TOKEN>.
 * - Otherwise, in production allows only loopback socket connections (no X-Forwarded-For trust).
 * - In development/test without METRICS_TOKEN, allows access for local tooling and tests.
 */
function createAuthorizeMetrics({ token = env.metricsToken, isProduction = env.isProduction } = {}) {
  return (req, res, next) => {
    if (token) {
      const [scheme, provided] = (req.headers.authorization || "").split(" ");
      if (scheme !== "Bearer" || !provided || !safeTokenEquals(provided, token)) {
        res.set("WWW-Authenticate", "Bearer");
        return res.status(401).json({
          success: false,
          error: {
            code: "METRICS_UNAUTHORIZED",
            message: "Valid Bearer token required to access metrics",
          },
          requestId: req?.id,
        });
      }
      return next();
    }

    if (isProduction) {
      const remoteIp = req.socket?.remoteAddress || "";
      if (!LOOPBACK_IPS.has(remoteIp)) {
        return res.status(403).json({
          success: false,
          error: {
            code: "METRICS_FORBIDDEN",
            message: "Metrics endpoint is restricted in production",
          },
          requestId: req?.id,
        });
      }
    }

    return next();
  };
}

const authorizeMetrics = createAuthorizeMetrics();

module.exports = authorizeMetrics;
module.exports.createAuthorizeMetrics = createAuthorizeMetrics;
