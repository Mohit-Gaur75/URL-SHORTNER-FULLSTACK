const workspaceService = require("../services/workspace.service");
const { logAudit } = require("../services/audit.service");

exports.listWorkspaces = async (req, res) => {
  const items = await workspaceService.listWorkspacesFor(req.user);
  res.json({ items });
};

exports.createWorkspace = async (req, res) => {
  const ws = await workspaceService.createWorkspace(req.user, req.validated.body);
  logAudit({ user: req.user, action: "WORKSPACE_CREATED", resourceType: "workspace", resourceId: ws.id, details: { name: ws.name, slug: ws.slug }, req });
  res.status(201).json(ws);
};

exports.getWorkspace = async (req, res) => {
  const ws = await workspaceService.getWorkspaceById(req.user, req.validated.params.id);
  res.json(ws);
};

exports.updateWorkspace = async (req, res) => {
  const ws = await workspaceService.updateWorkspace(req.user, req.validated.params.id, req.validated.body);
  logAudit({ user: req.user, action: "WORKSPACE_UPDATED", resourceType: "workspace", resourceId: ws.id, details: req.validated.body, req });
  res.json(ws);
};

exports.deleteWorkspace = async (req, res) => {
  await workspaceService.deleteWorkspace(req.user, req.validated.params.id);
  logAudit({ user: req.user, action: "WORKSPACE_DELETED", resourceType: "workspace", resourceId: req.validated.params.id, req });
  res.status(204).end();
};

exports.addMember = async (req, res) => {
  const ws = await workspaceService.addMember(req.user, req.validated.params.id, req.validated.body);
  logAudit({ user: req.user, action: "WORKSPACE_MEMBER_ADDED", resourceType: "workspace", resourceId: ws.id, details: req.validated.body, req });
  res.status(201).json(ws);
};

exports.updateMemberRole = async (req, res) => {
  const ws = await workspaceService.updateMemberRole(req.user, req.validated.params.id, req.validated.params.userId, req.validated.body);
  logAudit({ user: req.user, action: "WORKSPACE_MEMBER_UPDATED", resourceType: "workspace", resourceId: ws.id, details: { targetUserId: req.validated.params.userId, role: req.validated.body.role }, req });
  res.json(ws);
};

exports.removeMember = async (req, res) => {
  const ws = await workspaceService.removeMember(req.user, req.validated.params.id, req.validated.params.userId);
  logAudit({ user: req.user, action: "WORKSPACE_MEMBER_REMOVED", resourceType: "workspace", resourceId: ws.id, details: { targetUserId: req.validated.params.userId }, req });
  res.json(ws);
};
