const billingService = require("../services/billing.service");
const { logAudit } = require("../services/audit.service");

exports.listPlans = async (_req, res) => {
  res.json({
    provider: billingService.getBillingProvider(),
    plans: billingService.getPlansCatalog(),
  });
};

exports.getSummary = async (req, res) => {
  res.json(await billingService.getBillingSummary(req.user));
};

exports.checkout = async (req, res) => {
  const result = await billingService.changePlan(req.user, req.validated.body.plan);
  logAudit({
    user: req.user,
    action: "PLAN_CHANGED",
    resourceType: "billing",
    details: { plan: req.validated.body.plan, mode: result.mode },
    req,
  });
  res.json(result);
};

exports.cancel = async (req, res) => {
  const result = await billingService.cancelSubscription(req.user);
  logAudit({
    user: req.user,
    action: "SUBSCRIPTION_CANCELED",
    resourceType: "billing",
    details: { previousPlan: req.user.plan || "free" },
    req,
  });
  res.json(result);
};
