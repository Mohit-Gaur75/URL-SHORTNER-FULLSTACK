// Run with: npm test
process.env.NODE_ENV = "test";
process.env.MONGO_URI = "mongodb://127.0.0.1:1/test";
process.env.JWT_SECRET = "t".repeat(40);
process.env.BASE_URL = "http://localhost:5000";

const test = require("node:test");
const assert = require("node:assert/strict");

const app = require("../app");
const AuditLog = require("../models/auditLog.model");
const Url = require("../models/url.model");
const User = require("../models/user.model");
const ApiKey = require("../models/apiKey.model");
const Webhook = require("../models/webhook.model");
const ActionToken = require("../models/actionToken.model");
const CustomDomain = require("../models/customDomain.model");
const { _setRedisClientForTesting } = require("../config/redis");
const linkCache = require("../services/linkCache.service");
const urlService = require("../services/url.service");
const authService = require("../services/auth.service");
const sessionService = require("../services/session.service");
const webhookService = require("../services/webhook.service");
const linkHealthService = require("../services/linkHealth.service");
const webhookController = require("../controllers/webhook.controller");
const urlController = require("../controllers/url.controller");
const { hashPassword } = require("../utils/password");

function createMockRedis() {
  const store = new Map();
  return {
    store,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async set(key, value) {
      store.set(key, value);
      return "OK";
    },
    async del(key) {
      store.delete(key);
      return 1;
    },
  };
}

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(k, v) {
      this.headers[k.toLowerCase()] = v;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
}

test("AuditLog enum accepts webhook, api-key, and url health-check actions", () => {
  const requiredActions = [
    "API_KEY_CREATED",
    "API_KEY_REVOKED",
    "URL_HEALTH_CHECK",
    "WEBHOOK_CREATED",
    "WEBHOOK_UPDATED",
    "WEBHOOK_DELETED",
    "WEBHOOK_TESTED",
  ];

  for (const action of requiredActions) {
    assert.ok(AuditLog.AUDIT_ACTIONS.includes(action), `Missing AUDIT_ACTIONS entry: ${action}`);
    const doc = new AuditLog({ action });
    const err = doc.validateSync();
    assert.equal(err, undefined, `Validation failed for action ${action}: ${err?.message}`);
  }
});

test("webhook controller logs structured audit events on create, update, delete, and test", async (t) => {
  const auditCalls = [];
  t.mock.method(AuditLog, "create", async (doc) => {
    auditCalls.push(doc);
    return doc;
  });

  const user = { _id: "507f1f77bcf86cd799439011", role: "USER" };
  const webhookDoc = {
    _id: { toString: () => "660000000000000000000099" },
    url: "https://example.com/hook",
    description: "Hook",
    events: ["link.clicked"],
    status: "active",
    secret: "hook_sec_mock_audit_test_secret",
    failureCount: 0,
    lastDeliveredAt: null,
    lastStatusCode: null,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  t.mock.method(webhookService, "createWebhook", async () => webhookDoc);
  t.mock.method(Webhook, "countDocuments", async () => 0);
  t.mock.method(webhookService, "updateWebhook", async () => webhookDoc);
  t.mock.method(webhookService, "deleteWebhook", async () => {});
  t.mock.method(webhookService, "testWebhook", async () => ({
    delivery: { success: true, statusCode: 200, latencyMs: 42 },
    webhook: { id: "660000000000000000000099" },
  }));

  const makeReq = (extra = {}) => ({
    user,
    params: { id: "660000000000000000000099" },
    validated: { body: { url: webhookDoc.url, description: "Hook", events: ["link.clicked"] } },
    ip: "127.0.0.1",
    get: () => "TestAgent/1.0",
    ...extra,
  });

  await webhookController.createWebhook(makeReq(), createMockRes());
  await webhookController.updateWebhook(makeReq({ validated: { body: { status: "disabled" } } }), createMockRes());
  await webhookController.deleteWebhook(makeReq(), createMockRes());
  await webhookController.testWebhook(makeReq(), createMockRes());

  assert.equal(auditCalls.length, 4);
  assert.deepEqual(
    auditCalls.map((c) => c.action),
    ["WEBHOOK_CREATED", "WEBHOOK_UPDATED", "WEBHOOK_DELETED", "WEBHOOK_TESTED"]
  );
  for (const call of auditCalls) {
    assert.equal(call.user, user._id);
    assert.equal(call.resourceType, "webhook");
    assert.equal(call.resourceId, "660000000000000000000099");
    assert.equal(call.ip, "127.0.0.1");
  }
});

test("url.controller.checkHealth uses validated params and emits URL_HEALTH_CHECK audit log", async (t) => {
  const auditCalls = [];
  t.mock.method(AuditLog, "create", async (doc) => {
    auditCalls.push(doc);
    return doc;
  });

  let receivedId = null;
  t.mock.method(linkHealthService, "checkLinkHealthFor", async (_user, id) => {
    receivedId = id;
    return {
      _id: id,
      originalUrl: "https://example.com",
      shortCode: "hlth01",
      isCustomAlias: true,
      status: "active",
      clicks: 5,
      healthStatus: "healthy",
      healthStatusCode: 200,
      healthLatencyMs: 35,
      lastHealthCheckedAt: new Date(),
      healthError: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  });

  const req = {
    user: { _id: "507f1f77bcf86cd799439011", role: "USER" },
    params: { id: "raw-unvalidated-id" },
    validated: { params: { id: "660000000000000000000012" } },
    ip: "127.0.0.1",
    get: () => "TestAgent/1.0",
  };
  const res = createMockRes();
  await urlController.checkHealth(req, res);

  assert.equal(receivedId, "660000000000000000000012", "Must use req.validated.params.id");
  assert.equal(auditCalls.length, 1);
  assert.equal(auditCalls[0].action, "URL_HEALTH_CHECK");
  assert.equal(auditCalls[0].resourceType, "url");
  assert.equal(auditCalls[0].details.healthStatus, "healthy");
  assert.equal(res.body.healthStatus, "healthy");
});

test("listUrlsFor filters archived links by isArchived: true instead of status: archived", async (t) => {
  const capturedFilters = [];
  t.mock.method(Url, "find", (filter) => {
    capturedFilters.push(filter);
    return {
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: async () => [],
          }),
        }),
      }),
    };
  });
  t.mock.method(Url, "countDocuments", async () => 0);

  await urlService.listUrlsFor(
    { _id: "507f1f77bcf86cd799439011", role: "USER" },
    { page: 1, limit: 10, sort: "createdAt", order: "desc", status: "archived" }
  );

  await urlService.listUrlsFor(
    { _id: "507f1f77bcf86cd799439011", role: "USER" },
    { page: 1, limit: 10, sort: "createdAt", order: "desc", status: "active" }
  );

  const archivedFilter = capturedFilters[0];
  assert.deepEqual(archivedFilter.status, { $in: ["active", "disabled", null] });
  assert.ok(archivedFilter.$and.some((cond) => cond.isArchived === true));

  const activeFilter = capturedFilters[1];
  assert.deepEqual(activeFilter.status, { $in: ["active", null] });
  assert.ok(activeFilter.$and.some((cond) => cond.isArchived?.$ne === true));
});

test("Redis cache hit preserves OpenGraph metadata and dispatches link.clicked webhooks", async (t) => {
  const mockRedis = createMockRedis();
  _setRedisClientForTesting(mockRedis);
  t.after(() => _setRedisClientForTesting(null));

  const dispatched = [];
  t.mock.method(webhookService, "dispatchWebhookEvent", (userId, event, payload) => {
    dispatched.push({ userId: String(userId), event, payload });
  });

  let dbReads = 0;
  t.mock.method(Url, "findOne", async () => {
    dbReads++;
    return {
      _id: "507f1f77bcf86cd799439099",
      user: "507f1f77bcf86cd799439011",
      originalUrl: "https://example.com/og-target",
      shortCode: "ogcache1",
      status: "active",
      expiresAt: null,
      maxClicks: null,
      clicks: 0,
      isPasswordProtected: false,
      metaTitle: "Cached OG Title",
      metaDescription: "Cached OG Desc",
      metaImage: "https://example.com/og.png",
      targetingRules: [],
    };
  });
  t.mock.method(Url, "updateOne", async () => ({ acknowledged: true }));

  // 1. Cache miss populates Redis including owner and OG metadata
  const meta1 = {};
  const dest1 = await urlService.resolveShortCode("ogcache1", { context: { meta: meta1 } });
  assert.equal(dest1, "https://example.com/og-target");
  assert.equal(meta1.title, "Cached OG Title");
  assert.equal(dbReads, 1);

  // 2. Cache hit serves OG metadata & fires webhook without hitting MongoDB
  const meta2 = {};
  const dest2 = await urlService.resolveShortCode("ogcache1", { context: { meta: meta2 } });
  assert.equal(dest2, "https://example.com/og-target");
  assert.equal(dbReads, 1);
  assert.equal(meta2.title, "Cached OG Title");
  assert.equal(meta2.description, "Cached OG Desc");
  assert.equal(meta2.image, "https://example.com/og.png");

  assert.equal(dispatched.length, 2);
  assert.equal(dispatched[1].userId, "507f1f77bcf86cd799439011");
  assert.equal(dispatched[1].event, "link.clicked");
  assert.equal(dispatched[1].payload.originalUrl, "https://example.com/og-target");

  // 3. Legacy cache entry without owner/meta still resolves cleanly
  await mockRedis.set(
    linkCache.keyFor("legacy1"),
    JSON.stringify({ u: "https://example.com/legacy", id: "id1", e: null })
  );
  const legacyDest = await urlService.resolveShortCode("legacy1", { context: { meta: {} } });
  assert.equal(legacyDest, "https://example.com/legacy");
  assert.equal(dbReads, 1);
});

test("resolveShortCode (no Redis) never counts clicks on password-protected links without valid password", async (t) => {
  _setRedisClientForTesting(null);
  t.mock.method(webhookService, "dispatchWebhookEvent", () => {});
  const passwordHash = await hashPassword("secret123");

  let increments = 0;
  t.mock.method(Url, "findOneAndUpdate", async (filter) => {
    if (filter.isPasswordProtected?.$ne === true) {
      return null; // Password-protected link excluded from blind atomic increment
    }
    increments++;
    return { _id: "507f1f77bcf86cd799439055", clicks: 0 };
  });
  t.mock.method(Url, "findOne", async () => ({
    _id: "507f1f77bcf86cd799439055",
    user: "507f1f77bcf86cd799439011",
    originalUrl: "https://example.com/secret-dest",
    status: "active",
    expiresAt: null,
    maxClicks: null,
    clicks: 0,
    isPasswordProtected: true,
    passwordHash,
    targetingRules: [],
  }));

  await assert.rejects(
    () => urlService.resolveShortCode("pwlink1"),
    (err) => err.statusCode === 403 && err.code === "PASSWORD_REQUIRED"
  );
  assert.equal(increments, 0, "Missing password must not count a click");

  await assert.rejects(
    () => urlService.resolveShortCode("pwlink1", { context: { password: "wrong" } }),
    (err) => err.statusCode === 403 && err.code === "PASSWORD_REQUIRED"
  );
  assert.equal(increments, 0, "Wrong password must not count a click");

  const dest = await urlService.resolveShortCode("pwlink1", { context: { password: "secret123" } });
  assert.equal(dest, "https://example.com/secret-dest");
  assert.equal(increments, 1, "Valid password must count exactly one click");
});

test("verifyLinkPassword enforces password order, expiry, click caps, and targeting", async (t) => {
  t.mock.method(webhookService, "dispatchWebhookEvent", () => {});
  const passwordHash = await hashPassword("vaultPass");
  const pastDate = new Date(Date.now() - 60_000);

  // 1. Expired link still requires valid password first (no leak to wrong password)
  t.mock.method(Url, "findOne", async () => ({
    _id: "507f1f77bcf86cd799439077",
    user: "507f1f77bcf86cd799439011",
    originalUrl: "https://example.com/vault",
    expiredRedirectUrl: "https://example.com/fallback",
    status: "active",
    expiresAt: pastDate,
    maxClicks: null,
    clicks: 0,
    isPasswordProtected: true,
    passwordHash,
    targetingRules: [],
  }));

  await assert.rejects(
    () => urlService.verifyLinkPassword("vault1", "badPass"),
    (err) => err.statusCode === 401 && err.code === "INVALID_PASSWORD"
  );

  const expiredWithFallback = await urlService.verifyLinkPassword("vault1", "vaultPass");
  assert.deepEqual(expiredWithFallback, { success: true, redirectUrl: "https://example.com/fallback" });

  // 2. Expired link without fallback returns 410 LINK_EXPIRED
  t.mock.restoreAll();
  t.mock.method(webhookService, "dispatchWebhookEvent", () => {});
  t.mock.method(Url, "findOne", async () => ({
    _id: "507f1f77bcf86cd799439078",
    user: "507f1f77bcf86cd799439011",
    originalUrl: "https://example.com/vault",
    expiredRedirectUrl: null,
    status: "active",
    expiresAt: pastDate,
    maxClicks: null,
    clicks: 0,
    isPasswordProtected: true,
    passwordHash,
    targetingRules: [],
  }));
  await assert.rejects(
    () => urlService.verifyLinkPassword("vault2", "vaultPass"),
    (err) => err.statusCode === 410 && err.code === "LINK_EXPIRED"
  );

  // 3. Quota-capped live link increments atomically, fires quota_reached, and applies targeting
  t.mock.restoreAll();
  const dispatched = [];
  t.mock.method(webhookService, "dispatchWebhookEvent", (userId, event, payload) => {
    dispatched.push({ userId: String(userId), event, payload });
  });
  let atomicCalls = 0;
  t.mock.method(Url, "findOne", async () => ({
    _id: "507f1f77bcf86cd799439079",
    user: "507f1f77bcf86cd799439011",
    originalUrl: "https://example.com/default",
    expiredRedirectUrl: null,
    status: "active",
    expiresAt: null,
    maxClicks: 5,
    clicks: 4,
    isPasswordProtected: true,
    passwordHash,
    targetingRules: [{ type: "device", target: "ios", destination: "https://apps.apple.com/secret" }],
  }));
  t.mock.method(Url, "findOneAndUpdate", async () => {
    atomicCalls++;
    return { _id: "507f1f77bcf86cd799439079", clicks: 4 };
  });

  const unlocked = await urlService.verifyLinkPassword("vault3", "vaultPass", {
    context: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" },
  });
  assert.deepEqual(unlocked, { success: true, redirectUrl: "https://apps.apple.com/secret" });
  assert.equal(atomicCalls, 1);
  assert.ok(dispatched.some((e) => e.event === "link.clicked"));
  assert.ok(dispatched.some((e) => e.event === "link.quota_reached"));
});

test("deleteAccount revokes sessions, invalidates cache, soft-deletes links, and removes API keys & webhooks", async (t) => {
  const userId = "507f1f77bcf86cd799439011";
  const passwordHash = await hashPassword("correctPass123");
  const mockRedis = createMockRedis();
  _setRedisClientForTesting(mockRedis);
  t.after(() => _setRedisClientForTesting(null));

  await mockRedis.set(linkCache.keyFor("userlink1"), JSON.stringify({ u: "https://example.com", id: "1", e: null }));

  let endedSessions = false;
  let apiKeysDeleted = false;
  let webhooksDeleted = false;
  let urlsSoftDeleted = false;
  let userDeleted = false;

  t.mock.method(User, "findById", () => ({
    select: async () => ({ _id: userId, password: passwordHash }),
  }));
  t.mock.method(sessionService, "endAllSessions", async (id) => {
    assert.equal(id, userId);
    endedSessions = true;
  });
  t.mock.method(Url, "find", () => ({
    lean: async () => [{ shortCode: "userlink1" }],
  }));
  t.mock.method(Url, "updateMany", async () => {
    urlsSoftDeleted = true;
  });
  t.mock.method(ApiKey, "deleteMany", async (filter) => {
    assert.equal(filter.user, userId);
    apiKeysDeleted = true;
  });
  t.mock.method(Webhook, "deleteMany", async (filter) => {
    assert.equal(filter.user, userId);
    webhooksDeleted = true;
  });
  let actionTokensDeleted = false;
  let domainsDeleted = false;
  t.mock.method(ActionToken, "deleteMany", async (filter) => {
    assert.equal(filter.user, userId);
    actionTokensDeleted = true;
  });
  t.mock.method(CustomDomain, "deleteMany", async (filter) => {
    assert.equal(filter.user, userId);
    domainsDeleted = true;
  });
  t.mock.method(User, "findByIdAndDelete", async (id) => {
    assert.equal(id, userId);
    userDeleted = true;
  });

  await authService.deleteAccount(userId, "correctPass123");

  assert.equal(endedSessions, true);
  assert.equal(urlsSoftDeleted, true);
  assert.equal(apiKeysDeleted, true);
  assert.equal(webhooksDeleted, true);
  assert.equal(actionTokensDeleted, true);
  assert.equal(domainsDeleted, true);
  assert.equal(userDeleted, true);
  assert.equal(await mockRedis.get(linkCache.keyFor("userlink1")), null);
});

test("HTTP HEAD exposes X-Error-Code and CORS exposes it without counting clicks", async (t) => {
  const passwordHash = await hashPassword("secret");
  t.mock.method(Url, "findOne", async (filter) => {
    if ("status" in filter) {
      return {
        originalUrl: "https://example.com/private",
        isPasswordProtected: true,
        passwordHash,
      };
    }
    return { status: "deleted", expiresAt: null };
  });

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, () => resolve(srv));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const res = await fetch(`${base}/pwcheck1`, { method: "HEAD", redirect: "manual" });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get("x-error-code"), "PASSWORD_REQUIRED");
  assert.match(res.headers.get("access-control-expose-headers") || "", /X-Error-Code/i);
});
