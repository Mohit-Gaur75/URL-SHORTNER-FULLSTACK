const env = require("../config/env");
const urlService = require("../services/url.service");
const linkHealthService = require("../services/linkHealth.service");
const domainService = require("../services/domain.service");
const workspaceService = require("../services/workspace.service");
const billingService = require("../services/billing.service");
const { AuthenticationError } = require("../utils/errors");
const { logAudit } = require("../services/audit.service");

const formatShortUrl = (url) =>
  url.customDomain ? `https://${url.customDomain}/${url.shortCode}` : `${env.baseUrl}/${url.shortCode}`;

const toUrlResponse = (url) => {
  const isTimeExpired = Boolean(url.expiresAt && new Date(url.expiresAt) <= new Date());
  const isClickLimitReached = Boolean(url.maxClicks != null && url.clicks >= url.maxClicks);
  return {
    id: url._id,
    originalUrl: url.originalUrl,
    shortCode: url.shortCode,
    shortUrl: formatShortUrl(url),
    customDomain: url.customDomain ?? null,
    workspaceId: url.workspace ? String(url.workspace) : null,
    isCustomAlias: url.isCustomAlias,
    status: url.status,
    isArchived: Boolean(url.isArchived),
    isPasswordProtected: Boolean(url.isPasswordProtected),
    tags: url.tags || [],
    maxClicks: url.maxClicks ?? null,
    expiredRedirectUrl: url.expiredRedirectUrl ?? null,
    metaTitle: url.metaTitle ?? null,
    metaDescription: url.metaDescription ?? null,
    metaImage: url.metaImage ?? null,
    healthStatus: url.healthStatus || "unknown",
    healthStatusCode: url.healthStatusCode ?? null,
    healthLatencyMs: url.healthLatencyMs ?? null,
    lastHealthCheckedAt: url.lastHealthCheckedAt ?? null,
    healthError: url.healthError ?? null,
    targetingRules: url.targetingRules || [],
    clicks: url.clicks,
    lastClickedAt: url.lastClickedAt,
    expiresAt: url.expiresAt,
    createdAt: url.createdAt,
    updatedAt: url.updatedAt,
    isExpired: isTimeExpired || isClickLimitReached,
  };
};

exports.toUrlResponse = toUrlResponse;

exports.createUrl = async (req, res) => {
  const { originalUrl, customCode, customDomain, workspaceId, expiresAt, tags, maxClicks, expiredRedirectUrl, password, metaTitle, metaDescription, metaImage, targetingRules } = req.validated.body;

  if (customDomain && !req.user) {
    throw new AuthenticationError("Sign in to use a custom domain");
  }
  if (workspaceId && !req.user) {
    throw new AuthenticationError("Sign in to create links in a workspace");
  }
  if (workspaceId && req.user) {
    await workspaceService.getWorkspaceWithAccess(req.user, workspaceId, "editor");
  }
  if (req.user) {
    await billingService.enforceUserQuota(req.user, "links");
  }
  const verifiedDomain = customDomain && req.user
    ? await domainService.assertVerifiedDomainForUser(req.user._id, customDomain)
    : null;

  const existingDuplicate = req.user
    ? await urlService.findExistingByOriginalUrl({ originalUrl, userId: req.user._id })
    : null;

  const { url, created } = await urlService.createShortUrl({
    originalUrl,
    customCode,
    customDomain: verifiedDomain,
    workspaceId: workspaceId || null,
    expiresAt,
    tags,
    maxClicks,
    expiredRedirectUrl,
    password,
    metaTitle,
    metaDescription,
    metaImage,
    targetingRules,
    userId: req.user?._id ?? null,
  });

  if (req.user) {
    logAudit({
      user: req.user,
      action: "URL_CREATE",
      resourceType: "url",
      resourceId: url._id,
      details: { shortCode: url.shortCode, originalUrl: url.originalUrl },
      req,
    });
  }

  if (created) res.location(`/api/urls/${url._id}`);
  res.status(created ? 201 : 200).json({
    ...toUrlResponse(url),
    ...(existingDuplicate && String(existingDuplicate._id) !== String(url._id)
      ? {
          duplicateWarning: {
            message: "You previously shortened this destination URL",
            shortCode: existingDuplicate.shortCode,
            createdAt: existingDuplicate.createdAt,
          },
        }
      : {}),
  });
};

exports.bulkCreateUrls = async (req, res) => {
  const { urls } = req.validated.body;
  const results = await urlService.bulkCreateShortUrls({
    items: urls,
    userId: req.user?._id ?? null,
  });

  if (req.user) {
    logAudit({
      user: req.user,
      action: "URL_BULK_CREATE",
      resourceType: "url",
      details: {
        total: results.length,
        successful: results.filter((r) => r.success).length,
      },
      req,
    });
  }

  res.status(201).json({
    items: results.map((r) =>
      r.success
        ? { success: true, ...toUrlResponse(r.url), created: r.created }
        : { success: false, originalUrl: r.originalUrl, error: r.error }
    ),
    total: results.length,
    successful: results.filter((r) => r.success).length,
  });
};

exports.bulkActionUrls = async (req, res) => {
  const { ids, action } = req.validated.body;
  const summary = await urlService.bulkActionUrlsFor(req.user, { ids, action });

  if (req.user) {
    logAudit({
      user: req.user,
      action: "URL_BULK_UPDATE",
      resourceType: "url",
      details: summary,
      req,
    });
  }

  res.json(summary);
};

exports.listUrls = async (req, res) => {
  if (req.validated.query.workspaceId) {
    await workspaceService.getWorkspaceWithAccess(req.user, req.validated.query.workspaceId, "viewer");
  }
  const { items, page, limit, total, totalPages } = await urlService.listUrlsFor(req.user, req.validated.query);
  res.json({
    items: items.map(toUrlResponse),
    pagination: { page, limit, total, totalPages, hasNext: page < totalPages, hasPrev: page > 1 },
  });
};

exports.getUrl = async (req, res) => {
  const url = await urlService.getUrlFor(req.user, req.validated.params.id);
  res.json(toUrlResponse(url));
};

exports.updateUrl = async (req, res) => {
  const changes = { ...req.validated.body };
  if (changes.customDomain) {
    changes.customDomain = await domainService.assertVerifiedDomainForUser(req.user._id, changes.customDomain);
  }
  const url = await urlService.updateUrlFor(req.user, req.validated.params.id, changes);
  if (req.user) {
    logAudit({
      user: req.user,
      action: "URL_UPDATE",
      resourceType: "url",
      resourceId: url._id,
      details: req.validated.body,
      req,
    });
  }
  res.json(toUrlResponse(url));
};

exports.deleteUrl = async (req, res) => {
  await urlService.deleteUrlFor(req.user, req.validated.params.id);
  if (req.user) {
    logAudit({
      user: req.user,
      action: "URL_DELETE",
      resourceType: "url",
      resourceId: req.validated.params.id,
      req,
    });
  }
  res.status(204).end();
};

exports.restoreUrl = async (req, res) => {
  const url = await urlService.restoreUrlFor(req.user, req.validated.params.id);
  if (req.user) {
    logAudit({
      user: req.user,
      action: "URL_RESTORE",
      resourceType: "url",
      resourceId: url._id,
      req,
    });
  }
  res.json(toUrlResponse(url));
};

exports.checkHealth = async (req, res) => {
  const url = await linkHealthService.checkLinkHealthFor(req.user, req.validated.params.id);
  if (req.user) {
    logAudit({
      user: req.user,
      action: "URL_HEALTH_CHECK",
      resourceType: "url",
      resourceId: url._id,
      details: { healthStatus: url.healthStatus, statusCode: url.healthStatusCode, latencyMs: url.healthLatencyMs },
      req,
    });
  }
  res.json(toUrlResponse(url));
};

const CRAWLER_REGEX = /facebookexternalhit|twitterbot|linkedinbot|slackbot|whatsapp|telegrambot|discordbot|applebot|bingbot|googlebot/i;

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

exports.redirectUrl = async (req, res) => {
  // A HEAD request asks "what would a GET do?". It must not count as a visit.
  const countClick = req.method !== "HEAD";
  const userAgent = req.get("user-agent") || "";
  const countryHeader =
    req.get("cf-ipcountry") ||
    req.get("x-country-code") ||
    req.get("x-country") ||
    "Unknown";
  const ip = req.ip || req.get("x-forwarded-for") || req.connection?.remoteAddress || "";
  const password = req.get("x-link-password") || null;
  const meta = {};

  const context = {
    userAgent,
    referrer: req.get("referrer") || req.get("referer") || "",
    country: countryHeader,
    ip,
    host: req.hostname,
    password,
    doNotTrack: req.get("dnt") === "1" || req.get("sec-gpc") === "1",
    meta,
  };
  const destination = await urlService.resolveShortCode(req.params.code, { countClick, context });

  // If a social media crawler/bot requests the URL and custom OpenGraph metadata is configured:
  const isCrawler = CRAWLER_REGEX.test(userAgent);
  if (isCrawler && (meta.title || meta.description || meta.image)) {
    const title = meta.title || destination;
    const desc = meta.description || "";
    const image = meta.image || "";
    const shortUrl = `${env.baseUrl}/${req.params.code}`;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <meta property="og:type" content="website">
  <meta property="og:title" content="${escapeHtml(title)}">
  ${desc ? `<meta property="og:description" content="${escapeHtml(desc)}">` : ""}
  ${image ? `<meta property="og:image" content="${escapeHtml(image)}">` : ""}
  <meta property="og:url" content="${escapeHtml(shortUrl)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  ${desc ? `<meta name="twitter:description" content="${escapeHtml(desc)}">` : ""}
  ${image ? `<meta name="twitter:image" content="${escapeHtml(image)}">` : ""}
  <meta http-equiv="refresh" content="0;url=${escapeHtml(destination)}">
</head>
<body>
  <p>Redirecting to <a href="${escapeHtml(destination)}">${escapeHtml(destination)}</a>...</p>
</body>
</html>`);
  }

  // 302 Found: a TEMPORARY redirect. Browsers don't remember it, so every visit
  // comes back through us (to be counted, and to notice expiry or edits).
  res.redirect(302, destination);
};

exports.verifyPassword = async (req, res) => {
  const { password } = req.validated.body;
  const countryHeader =
    req.get("cf-ipcountry") ||
    req.get("x-country-code") ||
    req.get("x-country") ||
    "Unknown";
  const ip = req.ip || req.get("x-forwarded-for") || req.connection?.remoteAddress || "";

  const context = {
    userAgent: req.get("user-agent") || "",
    referrer: req.get("referrer") || req.get("referer") || "",
    country: countryHeader,
    ip,
    doNotTrack: req.get("dnt") === "1" || req.get("sec-gpc") === "1",
  };

  const result = await urlService.verifyLinkPassword(req.params.code, password, { context });
  res.json(result);
};

