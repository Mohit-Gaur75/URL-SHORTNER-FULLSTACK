const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const env = require("./config/env");
const requestId = require("./middleware/requestId");
const requestLogger = require("./middleware/requestLogger");
const { metricsMiddleware, register } = require("./config/metrics");
const authorizeMetrics = require("./middleware/authorizeMetrics");
const { sanitize } = require("./middleware/sanitize");
const preventHpp = require("./middleware/preventHpp");
const notFound = require("./middleware/notFound");
const errorHandler = require("./middleware/errorHandler");
const { globalFlood } = require("./middleware/rateLimit");

const app = express();

// Trust reverse proxy (Docker, Nginx, Cloudflare) for accurate client IP rate limiting
app.set("trust proxy", env.trustProxy);

// 1. Request ID assignment (first, so all logs and errors carry the ID)
app.use(requestId);

// 2. Structured request logging (tracks method, route, latency, and status)
app.use(requestLogger);

// 3. Prometheus metrics instrumentation
app.use(metricsMiddleware);

// Expose standard Prometheus scrape endpoint (protected in production / via METRICS_TOKEN)
app.get("/metrics", authorizeMetrics, async (req, res, next) => {
  try {
    res.set("Content-Type", register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    next(err);
  }
});

// 2. Production Security Headers with Helmet
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        fontSrc: ["'self'", "https:", "data:"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        imgSrc: ["'self'", "data:", "https:"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "https:", "'unsafe-inline'"],
        upgradeInsecureRequests: env.isProduction ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    hsts: env.isProduction
      ? {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: true,
        }
      : false,
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  })
);

// 3. Strict Cross-Origin Resource Sharing (CORS)
app.use(
  cors({
    origin: env.clientUrl,
    methods: ["GET", "HEAD", "POST", "PATCH", "DELETE", "OPTIONS"],
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    exposedHeaders: ["X-Request-Id", "Retry-After", "X-Error-Code"],
  })
);

// 4. Health Check Routes (Mounted BEFORE rate limiting so health probes are never throttled)
app.use("/api/health", require("./routes/health.routes"));

// 5. Global Anti-Flooding Rate Limiter
app.use("/api", globalFlood);

// 6. Body Parsing with strict payload size limit (prevents memory exhaustion)
app.use(express.json({ limit: "10kb" }));

// 7. Defense-in-depth: NoSQL injection & prototype pollution sanitization
app.use(sanitize);

// 8. HTTP Parameter Pollution (HPP) defense
app.use(preventHpp);

// API Endpoints
app.use("/api/auth", require("./routes/auth.routes"));
app.use("/api/urls", require("./routes/url.routes"));
app.use("/api/webhooks", require("./routes/webhook.routes"));
app.use("/api/domains", require("./routes/domain.routes"));
app.use("/api/workspaces", require("./routes/workspace.routes"));
app.use("/api/billing", require("./routes/billing.routes"));
app.use("/api/admin", require("./routes/admin.routes"));
app.use("/", require("./routes/redirect.routes")); // wildcard redirect route is last

// 404 & Centralized Error Handler
app.use(notFound);
app.use(errorHandler);

module.exports = app;
