// Run with: npm test
process.env.NODE_ENV = "test";
process.env.MONGO_URI = "mongodb://127.0.0.1:1/test";
process.env.JWT_SECRET = "t".repeat(40);
process.env.BASE_URL = "http://localhost:5000";

const test = require("node:test");
const assert = require("node:assert/strict");

const app = require("../app");
const Url = require("../models/url.model");
const { isPrivateIp, checkOutboundUrlSync, assertSafeOutboundUrl } = require("../utils/ssrf");
const { probeUrl } = require("../services/linkHealth.service");
const { deliverWebhook } = require("../services/webhook.service");
const { createWebhookBody } = require("../validators/webhook.validator");
const { createAuthorizeMetrics } = require("../middleware/authorizeMetrics");
const apiKeyService = require("../services/apiKey.service");
const { hashPassword } = require("../utils/password");
const { _setRedisClientForTesting } = require("../config/redis");

test("SSRF utility: accurately classifies private/restricted vs public IPs", () => {
  const blocked = [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.5",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:7f00:1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "64:ff9b::127.0.0.1",
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateIp(ip), true, `Expected ${ip} to be blocked`);
  }

  const allowed = [
    "1.1.1.1",
    "8.8.8.8",
    "93.184.216.34",
    "172.32.0.1",
    "100.128.0.1",
    "2606:2800:220:1:248:1893:25c8:1946",
  ];
  for (const ip of allowed) {
    assert.equal(isPrivateIp(ip), false, `Expected ${ip} to be allowed`);
  }
});

test("SSRF utility: validates hostnames, protocols, credentials, and resolved DNS", async () => {
  assert.equal(checkOutboundUrlSync("http://localhost:5000/api").ok, false);
  assert.equal(checkOutboundUrlSync("http://metadata.google.internal/computeMetadata/v1/").ok, false);
  assert.equal(checkOutboundUrlSync("http://service.internal/hook").ok, false);
  assert.equal(checkOutboundUrlSync("http://127.0.0.1/admin").ok, false);
  assert.equal(checkOutboundUrlSync("http://169.254.169.254/latest/meta-data/").ok, false);
  assert.equal(checkOutboundUrlSync("http://[::1]:5000/").ok, false);
  assert.equal(checkOutboundUrlSync("https://user:pass@example.com/hook").ok, false);
  assert.equal(checkOutboundUrlSync("file:///etc/passwd").ok, false);
  assert.equal(checkOutboundUrlSync("https://example.com/hook").ok, true);

  // DNS resolving to private IP must be rejected
  await assert.rejects(
    () =>
      assertSafeOutboundUrl("https://evil.example.test/hook", {
        lookup: async () => [{ address: "169.254.169.254", family: 4 }],
      }),
    (err) => err.code === "SSRF_BLOCKED"
  );

  // DNS resolving to public IP passes
  const parsed = await assertSafeOutboundUrl("https://safe.example.test/hook", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  assert.equal(parsed.hostname, "safe.example.test");

  // DNS ENOTFOUND lets caller's fetch emit canonical error
  const passThrough = await assertSafeOutboundUrl("https://missing.example.test/", {
    lookup: async () => {
      throw new Error("ENOTFOUND");
    },
  });
  assert.equal(passThrough.hostname, "missing.example.test");
});

test("probeUrl blocks SSRF target directly and on redirect hops", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });

  let fetchCalls = 0;
  global.fetch = async (url) => {
    fetchCalls++;
    if (String(url).startsWith("https://redirector.example")) {
      return {
        status: 302,
        statusText: "Found",
        headers: { get: (name) => (name.toLowerCase() === "location" ? "http://127.0.0.1:5000/api/health" : null) },
      };
    }
    return { status: 200, statusText: "OK", headers: { get: () => null } };
  };

  const direct = await probeUrl("http://169.254.169.254/latest/meta-data/");
  assert.equal(direct.status, "broken");
  assert.match(direct.error, /Blocked destination/i);
  assert.equal(fetchCalls, 0, "fetch must not be called for blocked literal IP");

  const viaRedirect = await probeUrl("https://redirector.example/hop");
  assert.equal(viaRedirect.status, "broken");
  assert.match(viaRedirect.error, /Blocked destination/i);
  assert.equal(fetchCalls, 1, "redirect to loopback must be blocked before second fetch");
});

test("deliverWebhook blocks SSRF targets and refuses to follow redirects", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });

  let capturedRedirect = null;
  let fetchCalls = 0;
  global.fetch = async (_url, options) => {
    fetchCalls++;
    capturedRedirect = options.redirect;
    return { status: 302, statusText: "Found" };
  };

  const blockedHook = {
    url: "http://127.0.0.1:9999/internal",
    secret: "mock_test_signing_secret",
    failureCount: 0,
    save: async () => {},
  };
  const blockedRes = await deliverWebhook(blockedHook, "link.clicked", {});
  assert.equal(blockedRes.success, false);
  assert.match(blockedRes.error, /Blocked destination/i);
  assert.equal(fetchCalls, 0);

  const redirectHook = {
    url: "https://example.com/hook",
    secret: "mock_test_signing_secret",
    failureCount: 0,
    save: async () => {},
  };
  const redirectRes = await deliverWebhook(redirectHook, "link.clicked", {});
  assert.equal(redirectRes.success, false);
  assert.equal(redirectRes.statusCode, 302);
  assert.equal(capturedRedirect, "manual");
});

test("webhook validator rejects localhost, metadata, and private IP webhook URLs", () => {
  for (const bad of [
    "http://localhost:3000/hook",
    "http://127.0.0.1/hook",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.10/hook",
    "https://user:pass@example.com/hook",
  ]) {
    assert.throws(() => createWebhookBody.parse({ url: bad }), `Expected rejection for ${bad}`);
  }
});

test("authorizeMetrics enforces Bearer token and production loopback restriction", () => {
  function runMiddleware(mw, { auth = "", remoteAddress = "203.0.113.5" } = {}) {
    let calledNext = false;
    const res = {
      statusCode: 200,
      headers: {},
      body: null,
      set(k, v) {
        this.headers[k.toLowerCase()] = v;
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
    };
    mw({ headers: auth ? { authorization: auth } : {}, socket: { remoteAddress }, id: "req-1" }, res, () => {
      calledNext = true;
    });
    return { calledNext, res };
  }

  const withToken = createAuthorizeMetrics({ token: "secret-metrics-token-123", isProduction: true });
  assert.equal(runMiddleware(withToken).res.statusCode, 401);
  assert.equal(runMiddleware(withToken).res.headers["www-authenticate"], "Bearer");
  assert.equal(runMiddleware(withToken, { auth: "Bearer wrong" }).res.statusCode, 401);
  assert.equal(runMiddleware(withToken, { auth: "Bearer secret-metrics-token-123" }).calledNext, true);

  const prodNoToken = createAuthorizeMetrics({ token: null, isProduction: true });
  assert.equal(runMiddleware(prodNoToken, { remoteAddress: "203.0.113.5" }).res.statusCode, 403);
  assert.equal(runMiddleware(prodNoToken, { remoteAddress: "127.0.0.1" }).calledNext, true);
  assert.equal(runMiddleware(prodNoToken, { remoteAddress: "::1" }).calledNext, true);
});

test("redirect endpoint ignores ?pwd= query string and only honors x-link-password header", async (t) => {
  _setRedisClientForTesting(null);
  const passwordHash = await hashPassword("correctPass");

  t.mock.method(Url, "findOneAndUpdate", async (filter) => {
    if (filter.isPasswordProtected?.$ne === true) return null;
    return { _id: "507f1f77bcf86cd799439088", clicks: 0 };
  });
  t.mock.method(Url, "findOne", async () => ({
    _id: "507f1f77bcf86cd799439088",
    user: null,
    originalUrl: "https://example.com/vault-target",
    status: "active",
    expiresAt: null,
    maxClicks: null,
    clicks: 0,
    isPasswordProtected: true,
    passwordHash,
    targetingRules: [],
  }));

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, () => resolve(srv));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const queryRes = await fetch(`${base}/pwquery1?pwd=correctPass`, { redirect: "manual" });
  assert.equal(queryRes.status, 403, "?pwd= query parameter must not unlock password-protected links");

  const headerRes = await fetch(`${base}/pwquery1`, {
    headers: { "x-link-password": "correctPass" },
    redirect: "manual",
  });
  assert.equal(headerRes.status, 302);
  assert.equal(headerRes.headers.get("location"), "https://example.com/vault-target");
});

test("API key service rejects legacy sk_live_ prefix and uses slk_live_", async () => {
  assert.equal(apiKeyService.API_KEY_PREFIX, "slk_live_");
  await assert.rejects(
    () => apiKeyService.authenticateApiKey("sk_" + "live_" + "a".repeat(48)),
    /Invalid API key format/
  );
});
