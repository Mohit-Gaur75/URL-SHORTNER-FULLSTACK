// Run with: npm test
process.env.NODE_ENV = "test";
process.env.MONGO_URI = "mongodb://127.0.0.1:1/test";
process.env.JWT_SECRET = "t".repeat(40);
process.env.BASE_URL = "http://localhost:5000";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const User = require("../models/user.model");
const Url = require("../models/url.model");
const ApiKey = require("../models/apiKey.model");
const Webhook = require("../models/webhook.model");
const CustomDomain = require("../models/customDomain.model");
const Workspace = require("../models/workspace.model");
const AuditLog = require("../models/auditLog.model");
const billingService = require("../services/billing.service");
const { checkoutBody } = require("../validators/billing.validator");

test("billing validator and AuditLog actions", () => {
  assert.equal(checkoutBody.parse({ plan: "pro" }).plan, "pro");
  assert.throws(() => checkoutBody.parse({ plan: "platinum" }), /plan must be one of/);

  for (const action of ["PLAN_CHANGED", "SUBSCRIPTION_CANCELED"]) {
    assert.ok(AuditLog.AUDIT_ACTIONS.includes(action));
    assert.equal(new AuditLog({ action }).validateSync(), undefined);
  }
});

test("enforceUserQuota blocks non-admins at plan limit and allows admins", async (t) => {
  t.mock.method(Url, "countDocuments", async () => 50);
  t.mock.method(ApiKey, "countDocuments", async () => 2);
  t.mock.method(Webhook, "countDocuments", async () => 2);

  const freeUser = { _id: "u1", role: "USER", plan: "free" };
  await assert.rejects(
    () => billingService.enforceUserQuota(freeUser, "links"),
    (err) => err.statusCode === 403 && err.code === "PLAN_LIMIT_REACHED"
  );
  await assert.rejects(
    () => billingService.enforceUserQuota(freeUser, "apiKeys"),
    (err) => err.statusCode === 403 && err.code === "PLAN_LIMIT_REACHED"
  );
  await assert.rejects(
    () => billingService.enforceUserQuota(freeUser, "webhooks"),
    (err) => err.statusCode === 403 && err.code === "PLAN_LIMIT_REACHED"
  );

  // Admin and enterprise bypass limits
  await assert.doesNotReject(() => billingService.enforceUserQuota({ _id: "a1", role: "ADMIN", plan: "free" }, "links"));
  await assert.doesNotReject(() => billingService.enforceUserQuota({ _id: "e1", role: "USER", plan: "enterprise" }, "links"));
});

test("getBillingSummary, sandbox upgrade, and cancellation update user plan", async (t) => {
  t.mock.method(Url, "countDocuments", async () => 5);
  t.mock.method(CustomDomain, "countDocuments", async () => 1);
  t.mock.method(Workspace, "countDocuments", async () => 1);
  t.mock.method(ApiKey, "countDocuments", async () => 1);
  t.mock.method(Webhook, "countDocuments", async () => 0);

  const summary = await billingService.getBillingSummary({ _id: "u1", role: "USER", plan: "free", billingStatus: "active" });
  assert.equal(summary.provider, "sandbox");
  assert.equal(summary.plan, "free");
  assert.equal(summary.usage.links, 5);
  assert.equal(summary.plans.length, 3);

  t.mock.method(User, "findByIdAndUpdate", async (_id, update) => ({
    plan: update.$set.plan,
    billingStatus: update.$set.billingStatus,
    planPeriodEnd: update.$set.planPeriodEnd,
  }));

  const upgraded = await billingService.changePlan({ _id: "u1" }, "pro");
  assert.equal(upgraded.mode, "sandbox");
  assert.equal(upgraded.plan, "pro");
  assert.ok(upgraded.planPeriodEnd instanceof Date);

  const canceled = await billingService.cancelSubscription({ _id: "u1" });
  assert.equal(canceled.plan, "free");
  assert.equal(canceled.billingStatus, "canceled");
  assert.equal(canceled.planPeriodEnd, null);
});

test("verifyStripeWebhookSignature validates HMAC timing-safe signatures", () => {
  const secret = "mock_webhook_signing_secret_for_tests";
  const body = JSON.stringify({ type: "checkout.session.completed" });
  const ts = "1700000000";
  const sig = crypto.createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");

  assert.equal(billingService.verifyStripeWebhookSignature(body, `t=${ts},v1=${sig}`, secret), true);
  assert.equal(billingService.verifyStripeWebhookSignature(body, `t=${ts},v1=${"0".repeat(64)}`, secret), false);
  assert.equal(billingService.verifyStripeWebhookSignature(body, "", secret), false);
  assert.equal(billingService.verifyStripeWebhookSignature(body, `t=${ts},v1=${sig}`, ""), false);
});
