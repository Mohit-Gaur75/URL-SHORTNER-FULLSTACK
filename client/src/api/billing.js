import http from "./http";

export const getBillingPlans = async () => (await http.get("/billing/plans")).data;

export const getBillingSummary = async () => (await http.get("/billing/summary")).data;

export const checkoutPlan = async (plan) => (await http.post("/billing/checkout", { plan })).data;

export const cancelSubscription = async () => (await http.post("/billing/cancel")).data;
