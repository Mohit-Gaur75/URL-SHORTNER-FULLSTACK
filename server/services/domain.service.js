const crypto = require("node:crypto");
const dns = require("node:dns").promises;
const CustomDomain = require("../models/customDomain.model");
const Url = require("../models/url.model");
const linkCache = require("./linkCache.service");
const { getPlanLimits } = require("../utils/plans");
const { AppError, ConflictError, NotFoundError } = require("../utils/errors");

function toDomainResponse(doc) {
  return {
    id: String(doc._id),
    domain: doc.domain,
    status: doc.status,
    verificationToken: doc.verificationToken,
    dnsRecord: {
      type: "TXT",
      host: `_shortlink-verify.${doc.domain}`,
      value: doc.verificationToken,
    },
    verifiedAt: doc.verifiedAt ?? null,
    lastCheckedAt: doc.lastCheckedAt ?? null,
    lastError: doc.lastError ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function addDomain(user, domain) {
  if (user.role !== "ADMIN") {
    const limits = getPlanLimits(user.plan);
    if (limits.maxCustomDomains != null) {
      const count = await CustomDomain.countDocuments({ user: user._id });
      if (count >= limits.maxCustomDomains) {
        throw new AppError(
          403,
          "PLAN_LIMIT_REACHED",
          `Your ${limits.name} plan allows up to ${limits.maxCustomDomains} custom domain(s). Upgrade to add more.`
        );
      }
    }
  }

  const verificationToken = `shortlink-verify=${crypto.randomBytes(16).toString("hex")}`;
  try {
    const doc = await CustomDomain.create({
      user: user._id,
      domain,
      verificationToken,
      status: "pending",
    });
    return toDomainResponse(doc);
  } catch (err) {
    if (err.code === 11000) {
      throw new ConflictError("This domain is already registered", "DOMAIN_TAKEN");
    }
    throw err;
  }
}

async function listDomains(user) {
  const filter = user.role === "ADMIN" ? {} : { user: user._id };
  const docs = await CustomDomain.find(filter).sort({ createdAt: -1 }).lean();
  return docs.map(toDomainResponse);
}

async function getDomainFor(user, domainId) {
  const filter = { _id: domainId };
  if (user.role !== "ADMIN") filter.user = user._id;
  const doc = await CustomDomain.findOne(filter);
  if (!doc) throw new NotFoundError("Custom domain not found", "DOMAIN_NOT_FOUND");
  return doc;
}

async function lookupTxtMatches(host, expectedToken, resolveTxt) {
  try {
    const records = await resolveTxt(host);
    const flat = records.map((chunks) => (Array.isArray(chunks) ? chunks.join("") : String(chunks)).trim());
    return flat.includes(expectedToken);
  } catch {
    return false;
  }
}

async function verifyDomain(user, domainId, { resolveTxt = dns.resolveTxt } = {}) {
  const doc = await getDomainFor(user, domainId);
  const now = new Date();
  const verifyHost = `_shortlink-verify.${doc.domain}`;

  const matched =
    (await lookupTxtMatches(verifyHost, doc.verificationToken, resolveTxt)) ||
    (await lookupTxtMatches(doc.domain, doc.verificationToken, resolveTxt));

  doc.lastCheckedAt = now;
  if (matched) {
    doc.status = "verified";
    doc.verifiedAt = now;
    doc.lastError = null;
  } else {
    doc.status = "failed";
    doc.lastError = `TXT record not found. Add ${verifyHost} = "${doc.verificationToken}" and retry.`;
  }
  await doc.save();

  return toDomainResponse(doc);
}

async function deleteDomain(user, domainId) {
  const doc = await getDomainFor(user, domainId);
  const linkedUrls = await Url.find({ customDomain: doc.domain }, { shortCode: 1 }).lean();

  await Promise.all([
    Url.updateMany({ customDomain: doc.domain }, { $set: { customDomain: null } }),
    CustomDomain.deleteOne({ _id: doc._id }),
    ...linkedUrls.map((u) => linkCache.invalidate(u.shortCode)),
  ]);
}

async function assertVerifiedDomainForUser(userId, domain) {
  if (!domain) return null;
  const normalized = String(domain).trim().toLowerCase();
  const doc = await CustomDomain.findOne({
    user: userId,
    domain: normalized,
    status: "verified",
  }).lean();
  if (!doc) {
    throw new AppError(400, "DOMAIN_NOT_VERIFIED", `Custom domain "${normalized}" is not verified for your account`);
  }
  return doc.domain;
}

module.exports = {
  toDomainResponse,
  addDomain,
  listDomains,
  verifyDomain,
  deleteDomain,
  assertVerifiedDomainForUser,
};
