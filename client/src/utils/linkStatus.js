/**
 * Canonical display status precedence shared across link tables and detail modals.
 */
export function getLinkDisplayStatus(link) {
  if (!link) return "unknown";
  if (link.status === "deleted") return "deleted";
  if (link.isArchived) return "archived";
  if (link.status === "disabled") return "disabled";
  if (link.isExpired) return "expired";
  return "active";
}

export function getLinkStatusLabel(link) {
  const status = getLinkDisplayStatus(link);
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function formatExpirySummary(link, status = getLinkDisplayStatus(link), nowMs = Date.now()) {
  if (!link?.expiresAt) {
    return { label: "Lifetime", tone: "muted" };
  }
  const expiryMs = new Date(link.expiresAt).getTime();
  const diffMs = expiryMs - nowMs;

  if (diffMs <= 0 || status === "expired") {
    return { label: "Expired", tone: "muted", date: new Date(link.expiresAt) };
  }

  const hoursLeft = Math.floor(diffMs / (1000 * 60 * 60));
  if (hoursLeft < 24) {
    return { label: `${hoursLeft}h left`, tone: "warning" };
  }

  const daysLeft = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  return { label: `Expires in ${daysLeft}d`, tone: "muted" };
}
