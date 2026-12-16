const PLANS = Object.freeze({
  free: Object.freeze({
    id: "free",
    name: "Free",
    priceMonthlyUsd: 0,
    maxLinks: 50,
    maxCustomDomains: 1,
    maxWorkspaces: 1,
    maxMembersPerWorkspace: 3,
    maxApiKeys: 2,
    maxWebhooks: 2,
  }),
  pro: Object.freeze({
    id: "pro",
    name: "Pro",
    priceMonthlyUsd: 19,
    maxLinks: 5000,
    maxCustomDomains: 10,
    maxWorkspaces: 10,
    maxMembersPerWorkspace: 25,
    maxApiKeys: 20,
    maxWebhooks: 20,
  }),
  enterprise: Object.freeze({
    id: "enterprise",
    name: "Enterprise",
    priceMonthlyUsd: 99,
    maxLinks: null,
    maxCustomDomains: null,
    maxWorkspaces: null,
    maxMembersPerWorkspace: null,
    maxApiKeys: null,
    maxWebhooks: null,
  }),
});

const PLAN_IDS = Object.freeze(Object.keys(PLANS));

function getPlanLimits(planId) {
  return PLANS[planId] || PLANS.free;
}

module.exports = { PLANS, PLAN_IDS, getPlanLimits };
