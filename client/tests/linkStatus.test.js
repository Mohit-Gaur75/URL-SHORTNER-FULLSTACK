import test from "node:test";
import assert from "node:assert/strict";
import { getLinkDisplayStatus, getLinkStatusLabel, formatExpirySummary } from "../src/utils/linkStatus.js";

test("getLinkDisplayStatus enforces status precedence", () => {
  assert.equal(getLinkDisplayStatus(null), "unknown");
  assert.equal(getLinkDisplayStatus({ status: "deleted", isArchived: true, isExpired: true }), "deleted");
  assert.equal(getLinkDisplayStatus({ status: "disabled", isArchived: true, isExpired: true }), "archived");
  assert.equal(getLinkDisplayStatus({ status: "disabled", isArchived: false, isExpired: true }), "disabled");
  assert.equal(getLinkDisplayStatus({ status: "active", isArchived: false, isExpired: true }), "expired");
  assert.equal(getLinkDisplayStatus({ status: "active", isArchived: false, isExpired: false }), "active");
});

test("getLinkStatusLabel capitalizes display status", () => {
  assert.equal(getLinkStatusLabel({ status: "active" }), "Active");
  assert.equal(getLinkStatusLabel({ status: "active", isArchived: true }), "Archived");
  assert.equal(getLinkStatusLabel({ status: "deleted" }), "Deleted");
});

test("formatExpirySummary handles lifetime, expired, <24h warning, and multi-day expiry", () => {
  const now = Date.parse("2026-12-16T12:00:00Z");

  assert.deepEqual(formatExpirySummary({ expiresAt: null }, "active", now), {
    label: "Lifetime",
    tone: "muted",
  });

  const past = formatExpirySummary({ expiresAt: "2026-12-15T12:00:00Z" }, "expired", now);
  assert.equal(past.label, "Expired");
  assert.equal(past.tone, "muted");
  assert.ok(past.date instanceof Date);

  assert.deepEqual(formatExpirySummary({ expiresAt: "2026-12-16T18:00:00Z" }, "active", now), {
    label: "6h left",
    tone: "warning",
  });

  assert.deepEqual(formatExpirySummary({ expiresAt: "2026-12-21T12:00:00Z" }, "active", now), {
    label: "Expires in 5d",
    tone: "muted",
  });
});
