const env = require("../config/env");
const logger = require("../config/logger");
const { assertSafeOutboundUrl } = require("../utils/ssrf");

let customTransport = null;

function setEmailTransport(fn) {
  customTransport = typeof fn === "function" ? fn : null;
}

async function sendEmail({ to, subject, text, html }) {
  const message = {
    from: env.emailFrom,
    to,
    subject,
    text,
    html,
  };

  if (customTransport) {
    return customTransport(message);
  }

  if (env.emailProvider === "resend") {
    if (!env.resendApiKey) {
      throw new Error("RESEND_API_KEY is required when EMAIL_PROVIDER=resend");
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.resendApiKey}`,
      },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new Error(`Resend API error: HTTP ${res.status}`);
    }
    return { provider: "resend", sent: true };
  }

  if (env.emailProvider === "webhook") {
    if (!env.emailWebhookUrl) {
      throw new Error("EMAIL_WEBHOOK_URL is required when EMAIL_PROVIDER=webhook");
    }
    await assertSafeOutboundUrl(env.emailWebhookUrl);
    const res = await fetch(env.emailWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Email webhook error: HTTP ${res.status}`);
    }
    return { provider: "webhook", sent: true };
  }

  // Default "log" provider for local dev / zero-config deployments (never logs raw tokens in production)
  if (env.nodeEnv !== "test") {
    logger.info({ to, subject, provider: "log" }, env.isProduction ? "Email queued (log transport)" : `[dev-email] ${text}`);
  }
  return { provider: "log", sent: true };
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function sendVerificationEmail({ to, name, token }) {
  const verifyUrl = `${env.clientUrl}/verify-email?token=${encodeURIComponent(token)}`;
  const safeName = escapeHtml(name || "there");
  return sendEmail({
    to,
    subject: "Verify your ShortLink email address",
    text: `Hi ${name || "there"}, verify your ShortLink account by opening: ${verifyUrl} (expires in ${env.emailVerificationTtlHours} hours).`,
    html: `<p>Hi ${safeName},</p><p>Please verify your email address for ShortLink:</p><p><a href="${escapeHtml(verifyUrl)}">${escapeHtml(verifyUrl)}</a></p><p>This link expires in ${env.emailVerificationTtlHours} hours.</p>`,
  });
}

async function sendPasswordResetEmail({ to, name, token }) {
  const resetUrl = `${env.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const safeName = escapeHtml(name || "there");
  return sendEmail({
    to,
    subject: "Reset your ShortLink password",
    text: `Hi ${name || "there"}, reset your ShortLink password by opening: ${resetUrl} (expires in ${env.passwordResetTtlMinutes} minutes). If you did not request this, ignore this email.`,
    html: `<p>Hi ${safeName},</p><p>Reset your password using the link below:</p><p><a href="${escapeHtml(resetUrl)}">${escapeHtml(resetUrl)}</a></p><p>This link expires in ${env.passwordResetTtlMinutes} minutes. If you did not request this, you can safely ignore this message.</p>`,
  });
}

module.exports = {
  setEmailTransport,
  sendEmail,
  sendVerificationEmail,
  sendPasswordResetEmail,
};
