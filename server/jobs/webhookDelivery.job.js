const Webhook = require("../models/webhook.model");
const webhookService = require("../services/webhook.service");

function isRetryableDelivery(result) {
  if (!result || result.success) return false;
  if (typeof result.error === "string" && result.error.startsWith("Blocked destination:")) {
    return false;
  }
  return result.statusCode === null || result.statusCode === 429 || result.statusCode >= 500;
}

async function processWebhookDelivery({ webhookId, event, payload }) {
  const webhook = await Webhook.findOne({ _id: webhookId, status: "active" });
  if (!webhook) {
    return { delivered: false, skipped: true };
  }

  const result = await webhookService.deliverWebhook(webhook, event, payload);

  if (isRetryableDelivery(result)) {
    throw new Error(result.error || `Retryable webhook delivery failure (HTTP ${result.statusCode ?? "network"})`);
  }

  return {
    delivered: result.success,
    statusCode: result.statusCode,
    skipped: false,
  };
}

module.exports = {
  isRetryableDelivery,
  processWebhookDelivery,
};
