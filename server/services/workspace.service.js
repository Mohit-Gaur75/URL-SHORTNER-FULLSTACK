const crypto = require("node:crypto");
const Workspace = require("../models/workspace.model");
const User = require("../models/user.model");
const Url = require("../models/url.model");
const { getPlanLimits } = require("../utils/plans");
const { AppError, ConflictError, AuthorizationError, NotFoundError } = require("../utils/errors");

const ROLE_LEVEL = Object.freeze({
  viewer: 1,
  editor: 2,
  admin: 3,
  owner: 4,
});

function hasMinRole(role, requiredRole) {
  return (ROLE_LEVEL[role] || 0) >= (ROLE_LEVEL[requiredRole] || 99);
}

function getMemberRole(workspace, userId) {
  const uid = String(userId);
  if (String(workspace.owner) === uid) return "owner";
  const match = (workspace.members || []).find((m) => String(m.user?._id || m.user) === uid);
  return match ? match.role : null;
}

function slugify(name) {
  const base = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "team"}-${crypto.randomBytes(2).toString("hex")}`;
}

function toWorkspaceResponse(ws, actorId = null) {
  const myRole = actorId ? getMemberRole(ws, actorId) : null;
  return {
    id: String(ws._id),
    name: ws.name,
    slug: ws.slug,
    ownerId: String(ws.owner?._id || ws.owner),
    myRole,
    memberCount: (ws.members || []).length,
    members: (ws.members || []).map((m) => ({
      userId: String(m.user?._id || m.user),
      name: m.user?.name || null,
      email: m.user?.email || null,
      role: m.role,
      joinedAt: m.joinedAt,
    })),
    createdAt: ws.createdAt,
    updatedAt: ws.updatedAt,
  };
}

async function createWorkspace(user, { name, slug }) {
  if (user.role !== "ADMIN") {
    const limits = getPlanLimits(user.plan);
    if (limits.maxWorkspaces != null) {
      const count = await Workspace.countDocuments({ owner: user._id });
      if (count >= limits.maxWorkspaces) {
        throw new AppError(
          403,
          "PLAN_LIMIT_REACHED",
          `Your ${limits.name} plan allows up to ${limits.maxWorkspaces} workspace(s). Upgrade to create more.`
        );
      }
    }
  }

  try {
    const ws = await Workspace.create({
      name,
      slug: slug || slugify(name),
      owner: user._id,
      members: [{ user: user._id, role: "owner", joinedAt: new Date() }],
    });
    return toWorkspaceResponse(ws, user._id);
  } catch (err) {
    if (err.code === 11000) {
      throw new ConflictError("Workspace slug is already taken", "WORKSPACE_SLUG_TAKEN");
    }
    throw err;
  }
}

async function listWorkspacesFor(user) {
  const filter = user.role === "ADMIN" ? {} : { "members.user": user._id };
  const docs = await Workspace.find(filter)
    .populate("members.user", "name email")
    .sort({ createdAt: -1 })
    .lean();
  return docs.map((ws) => toWorkspaceResponse(ws, user._id));
}

async function getWorkspaceWithAccess(user, workspaceId, requiredRole = "viewer") {
  const ws = await Workspace.findById(workspaceId).populate("members.user", "name email");
  if (!ws) throw new NotFoundError("Workspace not found", "WORKSPACE_NOT_FOUND");

  const memberRole = user.role === "ADMIN" ? "owner" : getMemberRole(ws, user._id);
  if (!memberRole || !hasMinRole(memberRole, requiredRole)) {
    throw new AuthorizationError("Insufficient workspace permissions", "WORKSPACE_FORBIDDEN");
  }
  return ws;
}

async function getWorkspaceById(user, workspaceId) {
  const ws = await getWorkspaceWithAccess(user, workspaceId, "viewer");
  return toWorkspaceResponse(ws, user._id);
}

async function updateWorkspace(user, workspaceId, { name }) {
  const ws = await getWorkspaceWithAccess(user, workspaceId, "admin");
  ws.name = name;
  await ws.save();
  return toWorkspaceResponse(ws, user._id);
}

async function deleteWorkspace(user, workspaceId) {
  const ws = await getWorkspaceWithAccess(user, workspaceId, "owner");
  await Promise.all([
    Url.updateMany({ workspace: ws._id }, { $set: { workspace: null } }),
    Workspace.deleteOne({ _id: ws._id }),
  ]);
}

async function addMember(user, workspaceId, { email, role }) {
  const ws = await getWorkspaceWithAccess(user, workspaceId, "admin");

  const ownerDoc = await User.findById(ws.owner).lean();
  const ownerPlan = ownerDoc?.plan || "free";
  if (user.role !== "ADMIN") {
    const limits = getPlanLimits(ownerPlan);
    if (limits.maxMembersPerWorkspace != null && ws.members.length >= limits.maxMembersPerWorkspace) {
      throw new AppError(
        403,
        "PLAN_LIMIT_REACHED",
        `Workspace member limit reached (${limits.maxMembersPerWorkspace} on ${limits.name} plan).`
      );
    }
  }

  const targetUser = await User.findOne({ email: String(email).trim().toLowerCase() }).lean();
  if (!targetUser) {
    throw new NotFoundError("No user account found with that email", "USER_NOT_FOUND");
  }

  const exists = ws.members.some((m) => String(m.user?._id || m.user) === String(targetUser._id));
  if (exists) {
    throw new ConflictError("User is already a member of this workspace", "MEMBER_EXISTS");
  }

  ws.members.push({ user: targetUser._id, role, joinedAt: new Date() });
  await ws.save();
  return toWorkspaceResponse(ws, user._id);
}

async function updateMemberRole(user, workspaceId, targetUserId, { role }) {
  const ws = await getWorkspaceWithAccess(user, workspaceId, "admin");
  if (String(ws.owner) === String(targetUserId)) {
    throw new AppError(400, "CANNOT_MODIFY_OWNER", "The workspace owner's role cannot be changed");
  }
  const member = ws.members.find((m) => String(m.user?._id || m.user) === String(targetUserId));
  if (!member) {
    throw new NotFoundError("Member not found in this workspace", "MEMBER_NOT_FOUND");
  }
  member.role = role;
  await ws.save();
  return toWorkspaceResponse(ws, user._id);
}

async function removeMember(user, workspaceId, targetUserId) {
  const isSelf = String(user._id) === String(targetUserId);
  const ws = await getWorkspaceWithAccess(user, workspaceId, isSelf ? "viewer" : "admin");

  if (String(ws.owner) === String(targetUserId)) {
    throw new AppError(400, "CANNOT_REMOVE_OWNER", "The workspace owner cannot be removed. Delete the workspace instead.");
  }

  const before = ws.members.length;
  ws.members = ws.members.filter((m) => String(m.user?._id || m.user) !== String(targetUserId));
  if (ws.members.length === before) {
    throw new NotFoundError("Member not found in this workspace", "MEMBER_NOT_FOUND");
  }

  await ws.save();
  return toWorkspaceResponse(ws, user._id);
}

module.exports = {
  ROLE_LEVEL,
  hasMinRole,
  getMemberRole,
  createWorkspace,
  listWorkspacesFor,
  getWorkspaceWithAccess,
  getWorkspaceById,
  updateWorkspace,
  deleteWorkspace,
  addMember,
  updateMemberRole,
  removeMember,
};
