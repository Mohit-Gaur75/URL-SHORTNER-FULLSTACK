// Run with: npm test
process.env.NODE_ENV = "test";
process.env.MONGO_URI = "mongodb://127.0.0.1:1/test";
process.env.JWT_SECRET = "t".repeat(40);
process.env.BASE_URL = "http://localhost:5000";

const test = require("node:test");
const assert = require("node:assert/strict");

const CustomDomain = require("../models/customDomain.model");
const Url = require("../models/url.model");
const AuditLog = require("../models/auditLog.model");
const domainService = require("../services/domain.service");
const urlController = require("../controllers/url.controller");
const { addDomainBody, normalizeDomainInput } = require("../validators/domain.validator");

test("domain validator normalizes valid FQDNs and rejects IPs/localhost/platform host", () => {
  assert.equal(normalizeDomainInput("https://GO.Example.com/path/"), "go.example.com");
  assert.equal(addDomainBody.parse({ domain: "https://go.acme.io/" }).domain, "go.acme.io");

  for (const bad of ["localhost", "127.0.0.1", "foo.internal", "notadomain", "http://192.168.1.1"]) {
    assert.throws(() => addDomainBody.parse({ domain: bad }), `Expected rejection for ${bad}`);
  }
});

test("AuditLog accepts domain lifecycle actions", () => {
  for (const action of ["DOMAIN_ADDED", "DOMAIN_VERIFIED", "DOMAIN_DELETED"]) {
    assert.ok(AuditLog.AUDIT_ACTIONS.includes(action));
    assert.equal(new AuditLog({ action }).validateSync(), undefined);
  }
});

test("domain service enforces plan quota, verifies DNS TXT record, and clears deleted domain from links", async (t) => {
  const user = { _id: "507f1f77bcf86cd799439011", role: "USER", plan: "free" };

  // 1. Plan limit enforcement (free plan = 1 custom domain)
  t.mock.method(CustomDomain, "countDocuments", async () => 1);
  await assert.rejects(
    () => domainService.addDomain(user, "go.second.com"),
    (err) => err.statusCode === 403 && err.code === "PLAN_LIMIT_REACHED"
  );

  // 2. DNS verification success & failure
  t.mock.restoreAll();
  const doc = {
    _id: "660000000000000000000055",
    user: user._id,
    domain: "go.brand.com",
    verificationToken: "shortlink-verify=abc123",
    status: "pending",
    save: async function () {
      return this;
    },
  };
  t.mock.method(CustomDomain, "findOne", async () => doc);

  const failed = await domainService.verifyDomain(user, doc._id, {
    resolveTxt: async () => [["wrong-token"]],
  });
  assert.equal(failed.status, "failed");
  assert.match(failed.lastError, /TXT record not found/);

  const verified = await domainService.verifyDomain(user, doc._id, {
    resolveTxt: async (host) => (host === "_shortlink-verify.go.brand.com" ? [["shortlink-verify=abc123"]] : []),
  });
  assert.equal(verified.status, "verified");
  assert.ok(verified.verifiedAt);

  // 3. Deletion clears customDomain on linked URLs
  t.mock.method(Url, "find", () => ({ lean: async () => [{ shortCode: "brnd01" }] }));
  let clearedFilter = null;
  t.mock.method(Url, "updateMany", async (filter, update) => {
    clearedFilter = { filter, update };
  });
  t.mock.method(CustomDomain, "deleteOne", async () => ({ deletedCount: 1 }));

  await domainService.deleteDomain(user, doc._id);
  assert.deepEqual(clearedFilter.filter, { customDomain: "go.brand.com" });
  assert.deepEqual(clearedFilter.update.$set, { customDomain: null });

  // 4. toUrlResponse formats branded shortUrl
  const res = urlController.toUrlResponse({
    _id: "1",
    originalUrl: "https://example.com",
    shortCode: "brnd01",
    customDomain: "go.brand.com",
    clicks: 0,
    status: "active",
  });
  assert.equal(res.shortUrl, "https://go.brand.com/brnd01");
  assert.equal(res.customDomain, "go.brand.com");
});
