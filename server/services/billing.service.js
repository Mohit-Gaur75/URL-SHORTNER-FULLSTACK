const crypto = require("node:crypto");
const User = require("../models/user.model");
const Url = require("../models/url.model");
const CustomDomain = require("../models/customDomain.model");
const Workspace = require("../models/workspace.model");
const ApiKey = require("../models/apiKey.model");
const Webhook = require("../models/webhook.model");
const { PLANS, PLAN_IDS, getPlanLimits } = require("../utils/plans");
const { AppError } = require("../utils/errors");

function getBillingProvider() {
  const configured = (process.env.BILLING_PROVIDER || "sandbox").toLowerCase();
  if (configured === "stripe" && process.env.STRIPE_SECRET_KEY) return "stripe";
  return "sandbox";
}

function getPlansCatalog() {
  return PLAN_IDS.map((id) => PLANS[id]);
}

async function getUsageCounts(userId) {
  const [links, customDomains, workspaces, apiKeys, webhooks] = await Promise.all([
    Url.countDocuments({ user: userId, status: { $ne: "deleted" } }),
    CustomDomain.countDocuments({ user: userId }),
    Workspace.countDocuments({ owner: userId }),
    ApiKey.countDocuments({ user: userId, status: "active" }),
    Webhook.countDocuments({ user: userId }),
  ]);
  return { links, customDomains, workspaces, apiKeys, webhooks };
}

async function getBillingSummary(user) {
  const planId = user.plan || "free";
  const limits = getPlanLimits(planId);
  const usage = await getUsageCounts(user._id);

  return {
    provider: getBillingProvider(),
    plan: planId,
    billingStatus: user.billingStatus || "active",
    planPeriodEnd: user.planPeriodEnd ?? null,
    limits,
    usage,
    plans: getPlansCatalog(),
  };
}

async function enforceUserQuota(user, resource) {
  if (!user || user.role === "ADMIN") return;
  const limits = getPlanLimits(user.plan);
  const map = {
    links: { max: limits.maxLinks, count: () => Url.countDocuments({ user: user._id, status: { $ne: "deleted" } }), label: "short links" },
    apiKeys: { max: limits.maxApiKeys, count: () => ApiKey.countDocuments({ user: user._id, status: "active" }), label: "active API keys" },
    webhooks: { max: limits.maxWebhooks, count: () => Webhook.countDocuments({ user: user._id }), label: "webhooks" },
    customDomains: { max: limits.maxCustomDomains, count: () => CustomDomain.countDocuments({ user: user._id }), label: "custom domains" },
    workspaces: { max: limits.maxWorkspaces, count: () => Workspace.countDocuments({ owner: user._id }), label: "workspaces" },
  };
  const cfg = map[resource];
  if (!cfg || cfg.max == null) return;

  const current = await cfg.count();
  if (current >= cfg.max) {
    throw new AppError(
      403,
      "PLAN_LIMIT_REACHED",
      `Your ${limits.name} plan allows up to ${cfg.max} ${cfg.label}. Upgrade your plan in Billing to add more.`
    );
  }
}

async function changePlan(user, targetPlan) {
  if (!PLAN_IDS.includes(targetPlan)) {
    throw new AppError(400, "INVALID_PLAN", `Plan must be one of: ${PLAN_IDS.join(", ")}`);
  }

  const provider = getBillingProvider();
  if (provider === "stripe" && targetPlan !== "free") {
    const priceEnvKey = `STRIPE_PRICE_${targetPlan.toUpperCase()}`;
    const priceId = process.env[priceEnvKey];
    if (!priceId) {
      throw new AppError(500, "BILLING_MISCONFIGURED", `Missing ${priceEnvKey} for Stripe checkout`);
    }

    const body = new URLSearchParams({
      mode: "subscription",
      "line_items[0][price]": priceId,
      "line_items[0][quantity]": "1",
      success_url: `${process.env.CLIENT_URL || "http://localhost:3000"}/billing?checkout=success`,
      cancel_url: `${process.env.CLIENT_URL || "http://localhost:3000"}/billing?checkout=canceled`,
      "metadata[userId]": String(user._id),
      "metadata[plan]": targetPlan,
    });

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new AppError(502, "BILLING_PROVIDER_ERROR", `Payment provider error (HTTP ${res.status})`);
    }
    const session = await res.json();
    return { mode: "stripe", checkoutUrl: session.url, plan: targetPlan };
  }

  // Sandbox / local billing provider (or downgrade to free)
  const periodEnd = targetPlan === "free" ? null : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const updated = await User.findByIdAndUpdate(
    user._id,
    {
      $set: {
        plan: targetPlan,
        billingStatus: "active",
        planPeriodEnd: periodEnd,
      },
    },
    { returnDocument: "after" }
  );

  return {
    mode: "sandbox",
    plan: updated?.plan || targetPlan,
    billingStatus: updated?.billingStatus || "active",
    planPeriodEnd: updated?.planPeriodEnd ?? periodEnd,
    limits: getPlanLimits(targetPlan),
  };
}

async function cancelSubscription(user) {
  const updated = await User.findByIdAndUpdate(
    user._id,
    {
      $set: {
        plan: "free",
        billingStatus: "canceled",
        planPeriodEnd: null,
      },
    },
    { returnDocument: "after" }
  );

  return {
    plan: updated?.plan || "free",
    billingStatus: updated?.billingStatus || "canceled",
    planPeriodEnd: null,
    limits: getPlanLimits("free"),
  };
}

function verifyStripeWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader) return false;
  const parts = Object.fromEntries(
    String(signatureHeader)
      .split(",")
      .map((kv) => kv.split("="))
  );
  if (!parts.t || !parts.v1) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${parts.t}.${rawBody}`)
    .digest();
  const provided = Buffer.from(parts.v1, "hex");
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

module.exports = {
  getBillingProvider,
  getPlansCatalog,
  getUsageCounts,
  getBillingSummary,
  enforceUserQuota,
  changePlan,
  cancelSubscription,
  verifyStripeWebhookSignature,
};
