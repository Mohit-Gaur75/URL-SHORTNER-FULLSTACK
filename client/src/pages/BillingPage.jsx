import { useEffect, useState } from "react";
import { getBillingSummary, checkoutPlan, cancelSubscription } from "../api/billing";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

function formatLimit(limit) {
  return limit == null ? "Unlimited" : limit.toLocaleString();
}

function UsageBar({ label, current, max }) {
  const pct = max == null ? 0 : Math.min(100, Math.round((current / Math.max(1, max)) * 100));
  const nearLimit = max != null && pct >= 85;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}>
        <span style={{ color: "var(--text-secondary)" }}>{label}</span>
        <strong>
          {current.toLocaleString()} / {formatLimit(max)}
        </strong>
      </div>
      <div style={{ height: 8, borderRadius: 999, background: "var(--bg-surface-raised)", overflow: "hidden" }}>
        <div
          style={{
            height: "100%",
            width: max == null ? "15%" : `${pct}%`,
            background: nearLimit ? "#f59e0b" : "var(--primary)",
            transition: "width 200ms ease",
          }}
        />
      </div>
    </div>
  );
}

export default function BillingPage() {
  const { updateUser } = useAuth();
  const { showSuccess, showError } = useToast();
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyPlan, setBusyPlan] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getBillingSummary()
      .then((data) => {
        if (active) setSummary(data);
      })
      .catch((err) => {
        if (active) setError(err.message || "Failed to load billing details");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refresh = async () => {
    const data = await getBillingSummary();
    setSummary(data);
    updateUser({ plan: data.plan });
  };

  const handleSelectPlan = async (planId) => {
    setBusyPlan(planId);
    setError("");
    try {
      const res = await checkoutPlan(planId);
      if (res.mode === "stripe" && res.checkoutUrl) {
        window.location.assign(res.checkoutUrl);
        return;
      }
      await refresh();
      showSuccess(`Switched to the ${planId.toUpperCase()} plan!`);
    } catch (err) {
      setError(err.message || "Failed to update subscription");
      showError(err.message || "Failed to update subscription");
    } finally {
      setBusyPlan(null);
    }
  };

  const handleCancel = async () => {
    if (!window.confirm("Cancel your subscription and downgrade to the Free plan?")) return;
    setBusyPlan("cancel");
    try {
      await cancelSubscription();
      await refresh();
      showSuccess("Subscription canceled. Downgraded to Free.");
    } catch (err) {
      showError(err.message || "Failed to cancel subscription");
    } finally {
      setBusyPlan(null);
    }
  };

  return (
    <div className="dashboard-container" style={{ maxWidth: 1020 }}>
      <div className="dashboard-header">
        <div className="dashboard-title-group">
          <h1>Billing &amp; Plan Quotas</h1>
          <p className="dashboard-subtitle">
            Monitor live resource usage and manage your subscription tier.
            {summary?.provider === "sandbox" && " (Sandbox mode active — plan switches apply immediately.)"}
          </p>
        </div>
      </div>

      {error && (
        <div className="alert-error" role="alert" style={{ marginBottom: "20px" }}>
          <span>{error}</span>
        </div>
      )}

      {loading || !summary ? (
        <div className="dashboard-card">
          <div className="skeleton" aria-busy="true">
            <div className="skeleton-row" style={{ height: "120px" }} />
          </div>
        </div>
      ) : (
        <>
          <div className="dashboard-card" style={{ marginBottom: "24px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "18px" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700 }}>
                  Current Plan: {summary.limits.name}
                </h2>
                <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: "4px" }}>
                  Status: <strong style={{ textTransform: "capitalize" }}>{summary.billingStatus}</strong>
                  {summary.planPeriodEnd && ` • Renews ${new Date(summary.planPeriodEnd).toLocaleDateString()}`}
                </div>
              </div>
              {summary.plan !== "free" && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={busyPlan === "cancel"}
                  onClick={handleCancel}
                >
                  {busyPlan === "cancel" ? "Canceling..." : "Cancel Subscription"}
                </button>
              )}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
              <UsageBar label="Short Links" current={summary.usage.links} max={summary.limits.maxLinks} />
              <UsageBar label="Custom Domains" current={summary.usage.customDomains} max={summary.limits.maxCustomDomains} />
              <UsageBar label="Workspaces" current={summary.usage.workspaces} max={summary.limits.maxWorkspaces} />
              <UsageBar label="Active API Keys" current={summary.usage.apiKeys} max={summary.limits.maxApiKeys} />
              <UsageBar label="Webhooks" current={summary.usage.webhooks} max={summary.limits.maxWebhooks} />
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "20px" }}>
            {summary.plans.map((plan) => {
              const isCurrent = plan.id === summary.plan;
              return (
                <div
                  key={plan.id}
                  className="dashboard-card"
                  style={{
                    border: isCurrent ? "1px solid var(--primary)" : "1px solid var(--border-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "14px",
                  }}
                >
                  <div>
                    <h3 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 700 }}>{plan.name}</h3>
                    <div style={{ fontSize: "1.8rem", fontWeight: 800, marginTop: "6px" }}>
                      ${plan.priceMonthlyUsd}
                      <span style={{ fontSize: "0.9rem", fontWeight: 400, color: "var(--text-muted)" }}>/mo</span>
                    </div>
                  </div>
                  <ul style={{ margin: 0, paddingLeft: "18px", color: "var(--text-secondary)", fontSize: "0.875rem", lineHeight: 1.8 }}>
                    <li>{formatLimit(plan.maxLinks)} short links</li>
                    <li>{formatLimit(plan.maxCustomDomains)} custom domains</li>
                    <li>{formatLimit(plan.maxWorkspaces)} team workspaces</li>
                    <li>{formatLimit(plan.maxMembersPerWorkspace)} members / workspace</li>
                    <li>{formatLimit(plan.maxApiKeys)} active API keys</li>
                    <li>{formatLimit(plan.maxWebhooks)} webhooks</li>
                  </ul>
                  <button
                    type="button"
                    className={isCurrent ? "btn btn-secondary" : "btn btn-primary"}
                    style={{ marginTop: "auto" }}
                    disabled={isCurrent || busyPlan !== null}
                    onClick={() => handleSelectPlan(plan.id)}
                  >
                    {isCurrent
                      ? "Current Plan"
                      : busyPlan === plan.id
                      ? "Updating..."
                      : plan.priceMonthlyUsd === 0
                      ? "Switch to Free"
                      : `Upgrade to ${plan.name}`}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
