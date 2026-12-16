const net = require("node:net");
const { z } = require("zod");
const env = require("../config/env");
const { idParams, bodyTypeError } = require("./common");
const { isBlockedHostname } = require("../utils/ssrf");

const OWN_HOST = new URL(env.baseUrl).hostname.toLowerCase();
const DOMAIN_REGEX = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function normalizeDomainInput(raw) {
  let value = String(raw || "").trim().toLowerCase();
  value = value.replace(/^https?:\/\//, "").split("/")[0].split("?")[0].split("#")[0];
  value = value.replace(/:\d+$/, "").replace(/\.+$/, "");
  return value;
}

const domainField = z
  .string({ error: "Domain is required" })
  .trim()
  .min(1, "Domain is required")
  .max(253, "Domain is too long")
  .transform((value, ctx) => {
    const normalized = normalizeDomainInput(value);
    if (!DOMAIN_REGEX.test(normalized) || net.isIP(normalized)) {
      ctx.addIssue({ code: "custom", message: "Enter a valid domain name (e.g. go.example.com)" });
      return z.NEVER;
    }
    if (isBlockedHostname(normalized) || normalized === OWN_HOST) {
      ctx.addIssue({ code: "custom", message: "This domain cannot be registered" });
      return z.NEVER;
    }
    return normalized;
  });

const addDomainBody = z.strictObject({ domain: domainField }, { error: bodyTypeError });

module.exports = { normalizeDomainInput, addDomainBody, idParams };
