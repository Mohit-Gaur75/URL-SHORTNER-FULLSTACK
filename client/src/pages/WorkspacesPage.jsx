import { useEffect, useState } from "react";
import {
  listWorkspaces,
  createWorkspace,
  deleteWorkspace,
  addWorkspaceMember,
  updateWorkspaceMemberRole,
  removeWorkspaceMember,
} from "../api/workspaces";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

export default function WorkspacesPage() {
  const { user } = useAuth();
  const { showSuccess, showError } = useToast();

  const [workspaces, setWorkspaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [inviteState, setInviteState] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listWorkspaces()
      .then((items) => {
        if (active) setWorkspaces(items || []);
      })
      .catch((err) => {
        if (active) setError(err.message || "Failed to load workspaces");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const replaceWorkspace = (updated) => {
    setWorkspaces((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError("");
    try {
      const ws = await createWorkspace({ name: name.trim() });
      setWorkspaces((prev) => [ws, ...prev]);
      setName("");
      showSuccess(`Workspace "${ws.name}" created!`);
    } catch (err) {
      setError(err.message || "Could not create workspace");
      showError(err.message || "Could not create workspace");
    } finally {
      setCreating(false);
    }
  };

  const handleInvite = async (e, workspaceId) => {
    e.preventDefault();
    const form = inviteState[workspaceId] || { email: "", role: "editor" };
    if (!form.email?.trim()) return;
    setBusyId(workspaceId);
    try {
      const updated = await addWorkspaceMember(workspaceId, {
        email: form.email.trim(),
        role: form.role || "viewer",
      });
      replaceWorkspace(updated);
      setInviteState((prev) => ({ ...prev, [workspaceId]: { email: "", role: "editor" } }));
      showSuccess("Member added to workspace!");
    } catch (err) {
      showError(err.message || "Failed to add member");
    } finally {
      setBusyId(null);
    }
  };

  const handleRoleChange = async (workspaceId, userId, role) => {
    setBusyId(`${workspaceId}:${userId}`);
    try {
      const updated = await updateWorkspaceMemberRole(workspaceId, userId, role);
      replaceWorkspace(updated);
      showSuccess("Member role updated");
    } catch (err) {
      showError(err.message || "Failed to update role");
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (workspaceId, userId, isSelf) => {
    const label = isSelf ? "leave this workspace" : "remove this member";
    if (!window.confirm(`Are you sure you want to ${label}?`)) return;
    setBusyId(`${workspaceId}:${userId}`);
    try {
      const updated = await removeWorkspaceMember(workspaceId, userId);
      if (isSelf) {
        setWorkspaces((prev) => prev.filter((w) => w.id !== workspaceId));
        showSuccess("Left workspace");
      } else {
        replaceWorkspace(updated);
        showSuccess("Member removed");
      }
    } catch (err) {
      showError(err.message || "Failed to remove member");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (ws) => {
    if (!window.confirm(`Delete workspace "${ws.name}"? Shared links will stay intact as personal links.`)) return;
    setBusyId(ws.id);
    try {
      await deleteWorkspace(ws.id);
      setWorkspaces((prev) => prev.filter((w) => w.id !== ws.id));
      showSuccess(`Deleted workspace "${ws.name}"`);
    } catch (err) {
      showError(err.message || "Failed to delete workspace");
    } finally {
      setBusyId(null);
    }
  };

  const currentUserId = String(user?.id || user?._id || "");

  return (
    <div className="dashboard-container" style={{ maxWidth: 960 }}>
      <div className="dashboard-header">
        <div className="dashboard-title-group">
          <h1>Team Workspaces</h1>
          <p className="dashboard-subtitle">
            Collaborate on shared short links with role-based permissions (owner, admin, editor, viewer).
          </p>
        </div>
      </div>

      <div className="dashboard-card" style={{ marginBottom: "24px" }}>
        <h2 style={{ fontSize: "1.05rem", fontWeight: 600, marginBottom: "12px" }}>Create Workspace</h2>
        <form onSubmit={handleCreate} style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <input
            type="text"
            className="form-input"
            placeholder="e.g. Growth Marketing"
            value={name}
            onChange={(e) => setName(e.target.value)}
            minLength={2}
            maxLength={60}
            style={{ flex: "1 1 280px" }}
            required
          />
          <button type="submit" className="btn btn-primary" disabled={creating || name.trim().length < 2}>
            {creating ? "Creating..." : "Create Workspace"}
          </button>
        </form>
        {error && (
          <div className="alert-error" role="alert" style={{ marginTop: "12px" }}>
            <span>{error}</span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="dashboard-card">
          <div className="skeleton" aria-busy="true">
            <div className="skeleton-row" style={{ height: "64px" }} />
          </div>
        </div>
      ) : workspaces.length === 0 ? (
        <div className="dashboard-card dashboard-state" style={{ padding: "32px 16px" }}>
          <p className="state-desc">You don&apos;t belong to any team workspaces yet.</p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          {workspaces.map((ws) => {
            const canManage = ws.myRole === "owner" || ws.myRole === "admin" || user?.role === "ADMIN";
            const isOwner = ws.myRole === "owner" || user?.role === "ADMIN";
            const form = inviteState[ws.id] || { email: "", role: "editor" };

            return (
              <div key={ws.id} className="dashboard-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "16px" }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700 }}>{ws.name}</h2>
                    <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginTop: "2px", fontFamily: "var(--font-mono)" }}>
                      /{ws.slug} &bull; Role: {ws.myRole || "member"} &bull; {ws.memberCount} {ws.memberCount === 1 ? "member" : "members"}
                    </div>
                  </div>
                  {isOwner && (
                    <button type="button" className="btn btn-danger btn-sm" disabled={busyId === ws.id} onClick={() => handleDelete(ws)}>
                      Delete Workspace
                    </button>
                  )}
                </div>

                {canManage && (
                  <form onSubmit={(e) => handleInvite(e, ws.id)} style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "16px" }}>
                    <input
                      type="email"
                      className="form-input"
                      placeholder="Teammate email address"
                      value={form.email}
                      onChange={(e) => setInviteState((prev) => ({ ...prev, [ws.id]: { ...form, email: e.target.value } }))}
                      style={{ flex: "1 1 220px" }}
                      required
                    />
                    <select
                      className="select-styled"
                      value={form.role}
                      onChange={(e) => setInviteState((prev) => ({ ...prev, [ws.id]: { ...form, role: e.target.value } }))}
                    >
                      <option value="viewer">Viewer</option>
                      <option value="editor">Editor</option>
                      <option value="admin">Admin</option>
                    </select>
                    <button type="submit" className="btn btn-secondary btn-sm" disabled={busyId === ws.id}>
                      Add Member
                    </button>
                  </form>
                )}

                <div className="table-wrap">
                  <table className="modern-table">
                    <thead>
                      <tr>
                        <th>Member</th>
                        <th>Email</th>
                        <th>Role</th>
                        <th style={{ textAlign: "right" }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ws.members.map((m) => {
                        const isSelf = m.userId === currentUserId;
                        const isWsOwner = m.role === "owner";
                        return (
                          <tr key={m.userId}>
                            <td style={{ fontWeight: 600 }}>{m.name || "Member"}</td>
                            <td style={{ color: "var(--text-secondary)", fontSize: "0.85rem" }}>{m.email || m.userId}</td>
                            <td>
                              {canManage && !isWsOwner ? (
                                <select
                                  className="select-styled"
                                  value={m.role}
                                  disabled={busyId === `${ws.id}:${m.userId}`}
                                  onChange={(e) => handleRoleChange(ws.id, m.userId, e.target.value)}
                                >
                                  <option value="viewer">viewer</option>
                                  <option value="editor">editor</option>
                                  <option value="admin">admin</option>
                                </select>
                              ) : (
                                <span className="badge badge-active" style={{ textTransform: "uppercase", fontSize: "0.7rem" }}>
                                  {m.role}
                                </span>
                              )}
                            </td>
                            <td style={{ textAlign: "right" }}>
                              {!isWsOwner && (canManage || isSelf) && (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  disabled={busyId === `${ws.id}:${m.userId}`}
                                  onClick={() => handleRemove(ws.id, m.userId, isSelf)}
                                >
                                  {isSelf ? "Leave" : "Remove"}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
