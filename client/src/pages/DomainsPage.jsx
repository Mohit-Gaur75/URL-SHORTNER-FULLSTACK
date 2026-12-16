import { useEffect, useState } from "react";
import { listDomains, addDomain, verifyDomain, deleteDomain } from "../api/domains";
import { useToast } from "../context/ToastContext";
import CopyButton from "../components/CopyButton";

const STATUS_STYLE = {
  verified: { bg: "rgba(16, 185, 129, 0.15)", color: "#34d399", border: "1px solid rgba(16, 185, 129, 0.3)" },
  pending: { bg: "rgba(245, 158, 11, 0.15)", color: "#fbbf24", border: "1px solid rgba(245, 158, 11, 0.3)" },
  failed: { bg: "rgba(239, 68, 68, 0.15)", color: "#f87171", border: "1px solid rgba(239, 68, 68, 0.3)" },
};

export default function DomainsPage() {
  const { showSuccess, showError } = useToast();
  const [domains, setDomains] = useState([]);
  const [loading, setLoading] = useState(true);
  const [domainInput, setDomainInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listDomains()
      .then((items) => {
        if (active) setDomains(items || []);
      })
      .catch((err) => {
        if (active) setError(err.message || "Failed to load custom domains");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refresh = async () => {
    const items = await listDomains();
    setDomains(items || []);
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!domainInput.trim()) return;
    setAdding(true);
    setError("");
    try {
      await addDomain(domainInput.trim());
      setDomainInput("");
      await refresh();
      showSuccess("Domain added! Configure the DNS TXT record to verify ownership.");
    } catch (err) {
      setError(err.message || "Could not add domain");
      showError(err.message || "Could not add domain");
    } finally {
      setAdding(false);
    }
  };

  const handleVerify = async (domain) => {
    setBusyId(domain.id);
    setError("");
    try {
      const updated = await verifyDomain(domain.id);
      setDomains((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      if (updated.status === "verified") {
        showSuccess(`${updated.domain} verified!`);
      } else {
        showError(updated.lastError || "Verification TXT record not found yet.");
      }
    } catch (err) {
      showError(err.message || "Verification failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (domain) => {
    if (!window.confirm(`Remove custom domain ${domain.domain}? Existing links will fall back to the default host.`)) {
      return;
    }
    setBusyId(domain.id);
    try {
      await deleteDomain(domain.id);
      setDomains((prev) => prev.filter((d) => d.id !== domain.id));
      showSuccess(`Removed ${domain.domain}`);
    } catch (err) {
      showError(err.message || "Failed to delete domain");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="dashboard-container" style={{ maxWidth: 960 }}>
      <div className="dashboard-header">
        <div className="dashboard-title-group">
          <h1>Custom Domains</h1>
          <p className="dashboard-subtitle">
            Connect branded domains with DNS TXT ownership verification for your shortened URLs.
          </p>
        </div>
      </div>

      <div className="dashboard-card" style={{ marginBottom: "24px" }}>
        <h2 style={{ fontSize: "1.05rem", fontWeight: 600, marginBottom: "12px" }}>Add Branded Domain</h2>
        <form onSubmit={handleAdd} style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <input
            type="text"
            className="form-input"
            placeholder="e.g. go.yourbrand.com"
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            style={{ flex: "1 1 280px" }}
            required
          />
          <button type="submit" className="btn btn-primary" disabled={adding || !domainInput.trim()}>
            {adding ? "Adding..." : "Add Domain"}
          </button>
        </form>
        {error && (
          <div className="alert-error" role="alert" style={{ marginTop: "12px" }}>
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="dashboard-card">
        <h2 style={{ fontSize: "1.05rem", fontWeight: 600, marginBottom: "16px" }}>Registered Domains</h2>
        {loading ? (
          <div className="skeleton" aria-busy="true">
            <div className="skeleton-row" style={{ height: "54px" }} />
          </div>
        ) : domains.length === 0 ? (
          <div className="dashboard-state" style={{ padding: "32px 16px" }}>
            <p className="state-desc">No custom domains connected yet.</p>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            {domains.map((d) => {
              const badgeStyle = STATUS_STYLE[d.status] || STATUS_STYLE.pending;
              return (
                <div
                  key={d.id}
                  style={{
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "var(--radius-md)",
                    padding: "16px",
                    background: "var(--bg-surface-raised)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                      <strong style={{ fontFamily: "var(--font-mono)", fontSize: "1rem" }}>{d.domain}</strong>
                      <span
                        className="badge"
                        style={{
                          background: badgeStyle.bg,
                          color: badgeStyle.color,
                          border: badgeStyle.border,
                          textTransform: "uppercase",
                          fontSize: "0.7rem",
                        }}
                      >
                        {d.status}
                      </span>
                    </div>
                    <div style={{ display: "flex", gap: "8px" }}>
                      {d.status !== "verified" && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busyId === d.id}
                          onClick={() => handleVerify(d)}
                        >
                          {busyId === d.id ? "Checking DNS..." : "Verify DNS"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={busyId === d.id}
                        onClick={() => handleDelete(d)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>

                  {d.status !== "verified" && (
                    <div style={{ marginTop: "12px", fontSize: "0.825rem", color: "var(--text-secondary)" }}>
                      <div style={{ marginBottom: "6px" }}>Add this DNS TXT record at your domain provider:</div>
                      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 12px", alignItems: "center", fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>
                        <span style={{ color: "var(--text-muted)" }}>Host</span>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <code>{d.dnsRecord.host}</code>
                          <CopyButton text={d.dnsRecord.host} />
                        </div>
                        <span style={{ color: "var(--text-muted)" }}>Value</span>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <code>{d.dnsRecord.value}</code>
                          <CopyButton text={d.dnsRecord.value} />
                        </div>
                      </div>
                      {d.lastError && (
                        <div style={{ color: "#f87171", marginTop: "8px", fontSize: "0.78rem" }}>{d.lastError}</div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
