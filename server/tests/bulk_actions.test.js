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
const { _setRedisClientForTesting } = require("../config/redis");
const linkCache = require("../services/linkCache.service");
const urlService = require("../services/url.service");
const { bulkActionBody } = require("../validators/url.validator");
const tokens = require("../utils/tokens");

const ID_1 = "660000000000000000000001";
const ID_2 = "660000000000000000000002";
const USER_ID = "507f1f77bcf86cd799439011";

test("bulkActionBody validates action enum, deduplicates ids, and enforces bounds", () => {
  const parsed = bulkActionBody.parse({ ids: [ID_1, ID_1, ID_2], action: "archive" });
  assert.deepEqual(parsed.ids, [ID_1, ID_2]);
  assert.equal(parsed.action, "archive");

  assert.throws(() => bulkActionBody.parse({ ids: [], action: "archive" }), /at least one link/);
  assert.throws(() => bulkActionBody.parse({ ids: ["bad-id"], action: "delete" }), /Invalid id/);
  assert.throws(() => bulkActionBody.parse({ ids: [ID_1], action: "nuke" }), /action must be one of/);
  assert.throws(
    () =>
      bulkActionBody.parse({
        ids: Array.from({ length: 51 }, (_, i) => `6600000000000000000000${String(i).padStart(2, "0")}`),
        action: "delete",
      }),
    /at most 50/
  );
});

test("bulkActionUrlsFor enforces ownership, updates matched links, invalidates cache, and resets expiry notification", async (t) => {
  const deletedKeys = [];
  _setRedisClientForTesting({
    async get() {
      return null;
    },
    async set() {
      return "OK";
    },
    async del(key) {
      deletedKeys.push(key);
      return 1;
    },
  });
  t.after(() => _setRedisClientForTesting(null));

  const findFilters = [];
  const updates = [];
  t.mock.method(Url, "find", (filter) => {
    findFilters.push(filter);
    return {
      lean: async () => [
        { _id: ID_1, shortCode: "bulkA1" },
        { _id: ID_2, shortCode: "bulkB2" },
      ],
    };
  });
  t.mock.method(Url, "updateMany", async (filter, update) => {
    updates.push({ filter, update });
    return { modifiedCount: 2 };
  });

  // 1. Regular user archive scopes by user & manageable statuses
  const archiveRes = await urlService.bulkActionUrlsFor({ _id: USER_ID, role: "USER" }, { ids: [ID_1, ID_2], action: "archive" });
  assert.deepEqual(archiveRes, { action: "archive", requested: 2, matched: 2, updated: 2 });
  assert.equal(findFilters[0].user, USER_ID);
  assert.deepEqual(findFilters[0].status, { $in: ["active", "disabled", null] });
  assert.deepEqual(updates[0].update.$set, { isArchived: true });
  assert.deepEqual(deletedKeys, [linkCache.keyFor("bulkA1"), linkCache.keyFor("bulkB2")]);

  // 2. Restore does not restrict status and clears expiredWebhookSentAt
  const restoreRes = await urlService.bulkActionUrlsFor({ _id: USER_ID, role: "ADMIN" }, { ids: [ID_1, ID_2], action: "restore" });
  assert.equal(restoreRes.updated, 2);
  assert.equal("user" in findFilters[1], false);
  assert.equal("status" in findFilters[1], false);
  assert.deepEqual(updates[1].update.$set, {
    status: "active",
    isArchived: false,
    expiredWebhookSentAt: null,
  });

  // 3. No matching links short-circuits safely
  t.mock.restoreAll();
  t.mock.method(Url, "find", () => ({ lean: async () => [] }));
  let updateCalled = false;
  t.mock.method(Url, "updateMany", async () => {
    updateCalled = true;
  });
  const emptyRes = await urlService.bulkActionUrlsFor({ _id: USER_ID, role: "USER" }, { ids: [ID_1], action: "delete" });
  assert.deepEqual(emptyRes, { action: "delete", requested: 1, matched: 0, updated: 0 });
  assert.equal(updateCalled, false);
});

test("HTTP POST /api/urls/bulk/action authenticates, validates, updates, and logs URL_BULK_UPDATE audit event", async (t) => {
  const user = { _id: USER_ID, role: "USER", tokenVersion: 0 };
  const token = tokens.signAccessToken(user);

  const audits = [];
  t.mock.method(User, "findById", async () => user);
  t.mock.method(AuditLog, "create", async (doc) => {
    audits.push(doc);
    return doc;
  });
  t.mock.method(Url, "find", () => ({
    lean: async () => [{ _id: ID_1, shortCode: "httpBulk1" }],
  }));
  t.mock.method(Url, "updateMany", async () => ({ modifiedCount: 1 }));

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, () => resolve(srv));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const res = await fetch(`${base}/api/urls/bulk/action`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ ids: [ID_1], action: "disable" }),
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { action: "disable", requested: 1, matched: 1, updated: 1 });
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, "URL_BULK_UPDATE");
  assert.ok(AuditLog.AUDIT_ACTIONS.includes("URL_BULK_UPDATE"));
});
