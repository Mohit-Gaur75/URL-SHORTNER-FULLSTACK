// Run with: npm test
process.env.NODE_ENV = "test";
process.env.MONGO_URI = "mongodb://127.0.0.1:1/test";
process.env.JWT_SECRET = "t".repeat(40);
process.env.BASE_URL = "http://localhost:5000";

const test = require("node:test");
const assert = require("node:assert/strict");

const Url = require("../models/url.model");
const Webhook = require("../models/webhook.model");
const webhookService = require("../services/webhook.service");
const urlService = require("../services/url.service");
const { _setRedisClientForTesting } = require("../config/redis");
const { isRetryableDelivery, processWebhookDelivery } = require("../jobs/webhookDelivery.job");
const { runLinkHealthChecks } = require("../jobs/linkHealthCheck.job");

test("webhookDelivery.job: classifies retryable vs permanent failures accurately", () => {
  assert.equal(isRetryableDelivery({ success: false, statusCode: null, error: "timeout" }), true);
  assert.equal(isRetryableDelivery({ success: false, statusCode: 429, error: "Too Many Requests" }), true);
  assert.equal(isRetryableDelivery({ success: false, statusCode: 500, error: "Server Error" }), true);
  assert.equal(isRetryableDelivery({ success: false, statusCode: 503, error: "Unavailable" }), true);

  assert.equal(isRetryableDelivery({ success: true, statusCode: 200, error: null }), false);
  assert.equal(isRetryableDelivery({ success: false, statusCode: 400, error: "Bad Request" }), false);
  assert.equal(isRetryableDelivery({ success: false, statusCode: 404, error: "Not Found" }), false);
  assert.equal(
    isRetryableDelivery({ success: false, statusCode: null, error: "Blocked destination: private IP" }),
    false
  );
});

test("webhookDelivery.job: skips inactive hooks, throws on retryable errors, resolves on permanent 4xx", async (t) => {
  // 1. Missing/disabled hook is skipped cleanly
  t.mock.method(Webhook, "findOne", async () => null);
  const skipped = await processWebhookDelivery({ webhookId: "660000000000000000000001", event: "link.clicked", payload: {} });
  assert.deepEqual(skipped, { delivered: false, skipped: true });

  // 2. Retryable 502 error throws so BullMQ retries with backoff
  t.mock.restoreAll();
  t.mock.method(Webhook, "findOne", async () => ({ _id: "wh1", url: "https://example.com/hook", secret: "mock_secret" }));
  t.mock.method(webhookService, "deliverWebhook", async () => ({ success: false, statusCode: 502, error: "Received HTTP 502" }));
  await assert.rejects(
    () => processWebhookDelivery({ webhookId: "wh1", event: "link.clicked", payload: {} }),
    /HTTP 502/
  );

  // 3. Permanent 400 error resolves without retrying
  t.mock.restoreAll();
  t.mock.method(Webhook, "findOne", async () => ({ _id: "wh1", url: "https://example.com/hook", secret: "mock_secret" }));
  t.mock.method(webhookService, "deliverWebhook", async () => ({ success: false, statusCode: 400, error: "Received HTTP 400" }));
  const permanent = await processWebhookDelivery({ webhookId: "wh1", event: "link.clicked", payload: {} });
  assert.deepEqual(permanent, { delivered: false, statusCode: 400, skipped: false });
});

test("webhook dispatch uses BullMQ enqueuer when registered and falls back on enqueue failure", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    webhookService.setWebhookEnqueuer(null);
    global.fetch = originalFetch;
  });

  const whDoc = {
    _id: "660000000000000000000077",
    url: "https://93.184.216.34/hook",
    secret: "mock_test_signing_secret",
    failureCount: 0,
    save: async () => {},
  };
  t.mock.method(Webhook, "find", async () => [whDoc]);

  // 1. Enqueuer receives job; direct fetch is not called
  let fetchCalls = 0;
  let resolveFallback;
  const fallbackCalled = new Promise((resolve) => {
    resolveFallback = resolve;
  });
  global.fetch = async () => {
    fetchCalls++;
    resolveFallback();
    return { status: 200, statusText: "OK" };
  };
  const enqueued = [];
  let resolveEnqueue;
  const enqueueCalled = new Promise((resolve) => {
    resolveEnqueue = resolve;
  });
  webhookService.setWebhookEnqueuer(async (job) => {
    enqueued.push(job);
    resolveEnqueue();
  });

  webhookService.dispatchWebhookEvent("507f1f77bcf86cd799439011", "link.clicked", { shortCode: "abc123" });
  await enqueueCalled;
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].webhookId, String(whDoc._id));
  assert.equal(fetchCalls, 0);

  // 2. When enqueuer throws, falls back to direct HTTP delivery
  webhookService.setWebhookEnqueuer(async () => {
    throw new Error("Redis unavailable");
  });
  webhookService.dispatchWebhookEvent("507f1f77bcf86cd799439011", "link.clicked", { shortCode: "abc123" });
  await fallbackCalled;
  assert.equal(fetchCalls, 1);
});

test("link.expired webhook is deduplicated via expiredWebhookSentAt and reset on extension/restore", async (t) => {
  _setRedisClientForTesting(null);
  const past = new Date(Date.now() - 60_000);
  let sentFlag = null;
  const dispatched = [];

  t.mock.method(webhookService, "dispatchWebhookEvent", (userId, event, payload) => {
    dispatched.push({ userId: String(userId), event, payload });
  });
  t.mock.method(Url, "findOne", async () => ({
    _id: "507f1f77bcf86cd7994390aa",
    user: "507f1f77bcf86cd799439011",
    originalUrl: "https://example.com/old",
    status: "active",
    expiresAt: past,
    maxClicks: null,
    clicks: 3,
    isPasswordProtected: false,
  }));
  t.mock.method(Url, "findOneAndUpdate", async (filter, update) => {
    if ("expiredWebhookSentAt" in filter) {
      if (sentFlag !== null) return null;
      sentFlag = update.$set.expiredWebhookSentAt;
      return { _id: filter._id };
    }
    if (update.$set && "expiredWebhookSentAt" in update.$set && update.$set.expiredWebhookSentAt === null) {
      sentFlag = null;
      return { _id: filter._id, shortCode: "exp001" };
    }
    return null;
  });

  // Two hits to expired link -> only 1 webhook dispatched
  await assert.rejects(() => urlService.resolveShortCode("exp001"), (err) => err.code === "LINK_EXPIRED");
  await assert.rejects(() => urlService.resolveShortCode("exp001"), (err) => err.code === "LINK_EXPIRED");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(dispatched.filter((d) => d.event === "link.expired").length, 1);

  // Extending expiry resets expiredWebhookSentAt to null
  await urlService.updateUrlFor(
    { _id: "507f1f77bcf86cd799439011", role: "USER" },
    "507f1f77bcf86cd7994390aa",
    { expiresAt: new Date(Date.now() + 86_400_000) }
  );
  assert.equal(sentFlag, null);

  // Restoring resets expiredWebhookSentAt to null
  sentFlag = new Date();
  await urlService.restoreUrlFor(
    { _id: "507f1f77bcf86cd799439011", role: "USER" },
    "507f1f77bcf86cd7994390aa"
  );
  assert.equal(sentFlag, null);
});

test("runLinkHealthChecks probes stale links with bounded updates and reports summary counts", async (t) => {
  const sampleLinks = [
    { _id: "id1", originalUrl: "https://healthy.example" },
    { _id: "id2", originalUrl: "https://slow.example" },
    { _id: "id3", originalUrl: "https://broken.example" },
  ];

  let capturedFilter = null;
  t.mock.method(Url, "find", (filter) => {
    capturedFilter = filter;
    return {
      sort: () => ({
        limit: () => ({
          lean: async () => sampleLinks,
        }),
      }),
    };
  });

  const updates = [];
  t.mock.method(Url, "updateOne", async (filter, update, options) => {
    updates.push({ filter, update, options });
    return { acknowledged: true };
  });

  const statuses = {
    "https://healthy.example": { status: "healthy", statusCode: 200, latencyMs: 40, error: null, checkedAt: new Date() },
    "https://slow.example": { status: "warning", statusCode: 200, latencyMs: 2800, error: "High latency", checkedAt: new Date() },
    "https://broken.example": { status: "broken", statusCode: 500, latencyMs: 120, error: "HTTP 500", checkedAt: new Date() },
  };

  const summary = await runLinkHealthChecks({
    concurrency: 2,
    probe: async (url) => statuses[url],
  });

  assert.deepEqual(summary, { checked: 3, healthy: 1, warning: 1, broken: 1 });
  assert.equal(capturedFilter.isArchived.$ne, true);
  assert.equal(updates.length, 3);
  assert.equal(updates[0].options.timestamps, false);
  assert.equal(updates[0].update.$set.healthStatus, "healthy");
  assert.equal(updates[2].update.$set.healthStatus, "broken");

  // Empty batch short-circuits without updates
  t.mock.restoreAll();
  t.mock.method(Url, "find", () => ({
    sort: () => ({
      limit: () => ({
        lean: async () => [],
      }),
    }),
  }));
  const empty = await runLinkHealthChecks({ probe: async () => { throw new Error("Should not probe"); } });
  assert.deepEqual(empty, { checked: 0, healthy: 0, warning: 0, broken: 0 });
});
