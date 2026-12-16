import { useState } from "react";
import { Link } from "react-router-dom";
import Modal from "./Modal";
import CopyButton from "./CopyButton";
import { checkLinkHealth } from "../api/urls";

export default function LinkDetailsModal({
  link,
  isOpen,
  open,
  onClose,
  onOpenQr,
  onOpenEdit,
  onToggleStatus,
  onOpenDelete,
  onLinkUpdated,
}) {
  const [healthOverride, setHealthOverride] = useState({ id: null, link: null, error: "" });
  const [checkingHealth, setCheckingHealth] = useState(false);

  const currentLink = healthOverride.id === link?.id && healthOverride.link ? healthOverride.link : link;
  const healthError = healthOverride.id === link?.id ? healthOverride.error : "";

  if (!currentLink) return null;

  const isModalOpen = Boolean(isOpen ?? open);
  const origin = window.location.origin;
  const shortUrl = currentLink.shortUrl || `${origin}/${currentLink.shortCode}`;

  const isExpired = Boolean(currentLink.isExpired);
  const statusLabel = currentLink.status === "deleted"
    ? "Deleted"
    : currentLink.isArchived
    ? "Archived"
    : isExpired
    ? "Expired"
    : currentLink.status === "disabled"
    ? "Disabled"
    : "Active";

  const statusBadgeClass =
    statusLabel === "Active"
      ? "badge-active"
      : statusLabel === "Disabled"
      ? "badge-disabled"
      : statusLabel === "Archived"
      ? "badge-archived"
      : "badge-expired";

  const formattedCreated = currentLink.createdAt
    ? new Date(currentLink.createdAt).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";

  const formattedExpiry = currentLink.expiresAt
    ? new Date(currentLink.expiresAt).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "Never expires";

  const quotaPercent = currentLink.maxClicks
    ? Math.min(100, Math.round(((currentLink.clicks || 0) / currentLink.maxClicks) * 100))
    : null;

  const handleCheckHealth = async () => {
    setCheckingHealth(true);
    setHealthOverride({ id: currentLink.id, link: currentLink, error: "" });
    try {
      const updated = await checkLinkHealth(currentLink.id);
      setHealthOverride({ id: updated.id, link: updated, error: "" });
      onLinkUpdated?.(updated);
    } catch (err) {
      setHealthOverride({
        id: currentLink.id,
        link: currentLink,
        error: err.response?.data?.error?.message || err.message || "Failed to probe destination link",
      });
    } finally {
      setCheckingHealth(false);
    }
  };

  return (
    <Modal open={isModalOpen} onClose={onClose} title="Link Telemetry & Analytics">
      <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
        {/* Top summary card */}
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "var(--radius-md)",
            padding: "16px 20px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "12px",
          }}
        >
          <div>
            <div style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)", marginBottom: "4px" }}>
              Shortened Endpoint
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <code style={{ fontSize: "1rem", color: "#38bdf8", fontWeight: 600 }}>
                {shortUrl}
              </code>
              <CopyButton text={shortUrl} />
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span className={`badge ${statusBadgeClass}`}>{statusLabel}</span>
            {currentLink.isArchived && <span className="badge badge-archived">Archived</span>}
            {currentLink.isPasswordProtected && (
              <span className="badge" style={{ background: "rgba(59, 130, 246, 0.15)", color: "#60a5fa", border: "1px solid rgba(59, 130, 246, 0.3)" }}>
                🔒 Passcode Protected
              </span>
            )}
            <button
              type="button"
              className="action-chip-btn"
              onClick={() => {
                onClose();
                onOpenQr(shortUrl);
              }}
              title="View QR Code"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                background: "var(--bg-surface-raised)",
                border: "1px solid var(--border-muted)",
                color: "var(--text-primary)",
                padding: "6px 12px",
                borderRadius: "var(--radius-md)",
                fontSize: "0.85rem",
                cursor: "pointer",
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="7" height="7" />
                <rect x="14" y="3" width="7" height="7" />
                <rect x="14" y="14" width="7" height="7" />
                <rect x="3" y="14" width="7" height="7" />
              </svg>
              QR Code
            </button>
          </div>
        </div>

        {/* Tags */}
        {currentLink.tags && currentLink.tags.length > 0 && (
          <div>
            <span style={{ display: "block", fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: "6px" }}>
              Tags
            </span>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {currentLink.tags.map((t) => (
                <span
                  key={t}
                  style={{
                    fontSize: "0.75rem",
                    padding: "2px 8px",
                    background: "var(--bg-surface-raised)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "var(--radius-sm)",
                    color: "var(--text-secondary)",
                    fontFamily: "var(--font-mono)",
                  }}
                >
                  #{t}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Metrics Grid */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: "12px" }}>
          <div style={{ background: "var(--surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)", padding: "14px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Total Clicks</div>
            <div style={{ fontSize: "1.4rem", fontWeight: 700, color: "var(--text-primary)", marginTop: "4px", fontVariantNumeric: "tabular-nums" }}>
              {currentLink.clicks || 0}
            </div>
          </div>

          <div style={{ background: "var(--surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)", padding: "14px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Click Quota</div>
            <div style={{ fontSize: "1rem", fontWeight: 600, color: currentLink.maxClicks ? "#f59e0b" : "var(--text-secondary)", marginTop: "6px" }}>
              {currentLink.maxClicks ? `${currentLink.clicks || 0} / ${currentLink.maxClicks}` : "Unlimited"}
            </div>
            {quotaPercent !== null && (
              <div style={{ height: "4px", background: "var(--border-subtle)", borderRadius: "2px", marginTop: "8px", overflow: "hidden" }}>
                <div style={{ height: "100%", width: `${quotaPercent}%`, background: quotaPercent >= 100 ? "var(--danger)" : "#f59e0b" }} />
              </div>
            )}
          </div>

          <div style={{ background: "var(--surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)", padding: "14px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Alias Engine</div>
            <div style={{ fontSize: "0.95rem", fontWeight: 600, color: currentLink.isCustomAlias ? "#a855f7" : "#60a5fa", marginTop: "8px" }}>
              {currentLink.isCustomAlias ? "Custom Vanity" : "Base62 Hash"}
            </div>
          </div>

          <div style={{ background: "var(--surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)", padding: "14px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Cache Tier</div>
            <div style={{ fontSize: "0.95rem", fontWeight: 600, color: "#34d399", marginTop: "8px" }}>
              Redis &lt; 2ms
            </div>
          </div>
        </div>

        {/* Destination Section */}
        <div>
          <label style={{ display: "block", fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: "6px" }}>
            Destination Target
          </label>
          <div
            style={{
              padding: "10px 14px",
              background: "var(--surface)",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border-subtle)",
              wordBreak: "break-all",
              fontSize: "0.875rem",
              color: "var(--text-secondary)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {currentLink.originalUrl}
            </span>
            <a
              href={currentLink.originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
              style={{ padding: "4px 10px", fontSize: "0.75rem", flexShrink: 0 }}
            >
              Open ↗
            </a>
          </div>
        </div>

        {/* Destination Health & Uptime Card */}
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "var(--radius-md)",
            padding: "14px 16px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px", flexWrap: "wrap", gap: "8px" }}>
            <div>
              <div style={{ fontSize: "0.85rem", fontWeight: 600, color: "var(--text-primary)" }}>
                Destination Health &amp; Availability
              </div>
              <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                Automated probe to detect broken redirects, timeouts, and latency
              </div>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={checkingHealth}
              onClick={handleCheckHealth}
              style={{ fontSize: "0.75rem", padding: "4px 10px" }}
            >
              {checkingHealth ? "Probing..." : "Check Health Now ⚡"}
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: "10px" }}>
            <div style={{ padding: "8px 10px", background: "var(--bg-surface-raised)", borderRadius: "var(--radius-sm)" }}>
              <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>Status</div>
              <div style={{
                fontSize: "0.85rem",
                fontWeight: 600,
                marginTop: "2px",
                color: currentLink.healthStatus === "healthy" ? "#10b981" : currentLink.healthStatus === "broken" ? "#ef4444" : currentLink.healthStatus === "warning" ? "#f59e0b" : "var(--text-secondary)"
              }}>
                {currentLink.healthStatus === "healthy" && "🟢 Healthy"}
                {currentLink.healthStatus === "broken" && "🔴 Broken"}
                {currentLink.healthStatus === "warning" && "🟠 Warning"}
                {(!currentLink.healthStatus || currentLink.healthStatus === "unknown") && "⚪ Unchecked"}
              </div>
            </div>

            <div style={{ padding: "8px 10px", background: "var(--bg-surface-raised)", borderRadius: "var(--radius-sm)" }}>
              <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>HTTP Code</div>
              <div style={{ fontSize: "0.85rem", fontWeight: 600, marginTop: "2px", color: "var(--text-primary)" }}>
                {currentLink.healthStatusCode ? `HTTP ${currentLink.healthStatusCode}` : "—"}
              </div>
            </div>

            <div style={{ padding: "8px 10px", background: "var(--bg-surface-raised)", borderRadius: "var(--radius-sm)" }}>
              <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>Latency</div>
              <div style={{ fontSize: "0.85rem", fontWeight: 600, marginTop: "2px", color: "var(--text-primary)" }}>
                {currentLink.healthLatencyMs != null ? `${currentLink.healthLatencyMs} ms` : "—"}
              </div>
            </div>

            <div style={{ padding: "8px 10px", background: "var(--bg-surface-raised)", borderRadius: "var(--radius-sm)" }}>
              <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>Last Checked</div>
              <div style={{ fontSize: "0.75rem", fontWeight: 500, marginTop: "4px", color: "var(--text-secondary)" }}>
                {currentLink.lastHealthCheckedAt ? new Date(currentLink.lastHealthCheckedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "Never"}
              </div>
            </div>
          </div>

          {(currentLink.healthError || healthError) && (
            <div style={{ marginTop: "10px", fontSize: "0.75rem", color: "#ef4444", background: "rgba(239, 68, 68, 0.08)", padding: "6px 10px", borderRadius: "var(--radius-sm)", border: "1px solid rgba(239, 68, 68, 0.2)" }}>
              ⚠️ {healthError || currentLink.healthError}
            </div>
          )}
        </div>

        {/* Expired Fallback URL if defined */}
        {currentLink.expiredRedirectUrl && (
          <div>
            <label style={{ display: "block", fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: "6px" }}>
              Fallback URL (When Expired / Quota Exceeded)
            </label>
            <div
              style={{
                padding: "8px 12px",
                background: "var(--surface)",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border-subtle)",
                fontSize: "0.85rem",
                color: "#f59e0b",
                fontFamily: "var(--font-mono)",
                wordBreak: "break-all",
              }}
            >
              {currentLink.expiredRedirectUrl}
            </div>
          </div>
        )}

        {/* Dynamic Targeting Rules */}
        {currentLink.targetingRules && currentLink.targetingRules.length > 0 && (
          <div>
            <label style={{ display: "block", fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: "6px" }}>
              Targeted Dynamic Routing Rules ({currentLink.targetingRules.length})
            </label>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "6px",
              }}
            >
              {currentLink.targetingRules.map((rule, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 12px",
                    background: "var(--surface)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "var(--radius-sm)",
                    fontSize: "0.8rem",
                    gap: "10px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", overflow: "hidden" }}>
                    <span
                      style={{
                        padding: "2px 6px",
                        background: "var(--bg-surface-raised)",
                        borderRadius: "var(--radius-sm)",
                        fontFamily: "var(--font-mono)",
                        fontWeight: 600,
                        color: rule.type === "device" ? "#38bdf8" : "#a855f7",
                        flexShrink: 0,
                      }}
                    >
                      {rule.type === "device" ? `📱 ${rule.target}` : `🌐 ${rule.target.toUpperCase()}`}
                    </span>
                    <span style={{ color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {rule.destination}
                    </span>
                  </div>
                  <a
                    href={rule.destination}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-secondary btn-sm"
                    style={{ padding: "2px 8px", fontSize: "0.7rem", flexShrink: 0 }}
                  >
                    Open ↗
                  </a>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Social Card / OpenGraph Preview */}
        {(currentLink.metaTitle || currentLink.metaDescription || currentLink.metaImage) && (
          <div>
            <label style={{ display: "block", fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: "6px" }}>
              Social Card Embed Preview (OpenGraph)
            </label>
            <div
              style={{
                borderRadius: "8px",
                border: "1px solid var(--border-subtle)",
                overflow: "hidden",
                background: "var(--surface)",
              }}
            >
              {currentLink.metaImage && (
                <img
                  src={currentLink.metaImage}
                  alt="OpenGraph thumbnail"
                  style={{ width: "100%", height: 140, objectFit: "cover", display: "block" }}
                  onError={(e) => { e.target.style.display = "none"; }}
                />
              )}
              <div style={{ padding: "10px 14px" }}>
                <div style={{ fontWeight: 600, fontSize: "0.9rem", color: "var(--text-primary)", marginBottom: "3px" }}>
                  {currentLink.metaTitle || currentLink.originalUrl}
                </div>
                {currentLink.metaDescription && (
                  <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)", lineHeight: 1.4 }}>
                    {currentLink.metaDescription}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Timestamps */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", fontSize: "0.85rem" }}>
          <div>
            <span style={{ color: "var(--text-muted)", display: "block", marginBottom: "2px" }}>Created</span>
            <span style={{ color: "var(--text-secondary)", fontWeight: 500 }}>{formattedCreated}</span>
          </div>
          <div>
            <span style={{ color: "var(--text-muted)", display: "block", marginBottom: "2px" }}>Expiration</span>
            <span style={{ color: "var(--text-secondary)", fontWeight: 500 }}>{formattedExpiry}</span>
          </div>
        </div>

        {/* Full Analytics Deep-Dive Banner */}
        <div
          style={{
            background: "rgba(59, 130, 246, 0.08)",
            border: "1px solid rgba(59, 130, 246, 0.25)",
            borderRadius: "var(--radius-md)",
            padding: "12px 16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "10px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="20" x2="18" y2="10" />
              <line x1="12" y1="20" x2="12" y2="4" />
              <line x1="6" y1="20" x2="6" y2="14" />
            </svg>
            <span style={{ fontSize: "0.875rem", color: "var(--text-primary)", fontWeight: 500 }}>
              Device, browser, country &amp; timeseries charts available
            </span>
          </div>
          <Link
            to={`/analytics?linkId=${currentLink.id}`}
            onClick={onClose}
            className="btn btn-primary btn-sm"
            style={{ fontSize: "0.8rem", padding: "5px 12px" }}
          >
            Open Analytics Hub &rarr;
          </Link>
        </div>

        {/* Modal Action Footer */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid var(--border-subtle)",
            paddingTop: "16px",
            marginTop: "4px",
            flexWrap: "wrap",
            gap: "10px",
          }}
        >
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => {
              onClose();
              onOpenDelete(currentLink);
            }}
          >
            Delete Link
          </button>

          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                onToggleStatus(currentLink);
                onClose();
              }}
            >
              {currentLink.status === "disabled" ? "Enable Link" : "Disable Link"}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                onClose();
                onOpenEdit(currentLink);
              }}
            >
              Edit Details
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}