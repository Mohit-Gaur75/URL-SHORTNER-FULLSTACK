// Run with: npm test
process.env.NODE_ENV = "test";
process.env.MONGO_URI = "mongodb://127.0.0.1:1/test";
process.env.JWT_SECRET = "t".repeat(40);
process.env.BASE_URL = "http://localhost:5000";

const test = require("node:test");
const assert = require("node:assert/strict");

const Workspace = require("../models/workspace.model");
const User = require("../models/user.model");
const Url = require("../models/url.model");
const AuditLog = require("../models/auditLog.model");
const workspaceService = require("../services/workspace.service");
const { createWorkspaceBody, addMemberBody } = require("../validators/workspace.validator");

const OWNER_ID = "507f1f77bcf86cd799439011";
const EDITOR_ID = "507f1f77bcf86cd799439012";
const VIEWER_ID = "507f1f77bcf86cd799439013";
const OUTSIDER_ID = "507f1f77bcf86cd799439014";

test("workspace validators and AuditLog actions", () => {
  assert.equal(createWorkspaceBody.parse({ name: "Marketing Team", slug: "mkt-team" }).slug, "mkt-team");
  assert.throws(() => createWorkspaceBody.parse({ name: "A" }), /at least 2/);
  assert.equal(addMemberBody.parse({ email: "DEV@ACME.COM" }).role, "viewer");
  assert.throws(() => addMemberBody.parse({ email: "dev@acme.com", role: "owner" }), /admin, editor, or viewer/);

  for (const action of [
    "WORKSPACE_CREATED",
    "WORKSPACE_UPDATED",
    "WORKSPACE_DELETED",
    "WORKSPACE_MEMBER_ADDED",
    "WORKSPACE_MEMBER_UPDATED",
    "WORKSPACE_MEMBER_REMOVED",
  ]) {
    assert.ok(AuditLog.AUDIT_ACTIONS.includes(action));
    assert.equal(new AuditLog({ action }).validateSync(), undefined);
  }
});

test("workspace RBAC matrix enforces viewer/editor/admin/owner permissions and owner protection", async (t) => {
  const wsDoc = {
    _id: "6600000000000000000000aa",
    name: "Core Team",
    slug: "core-team",
    owner: OWNER_ID,
    members: [
      { user: OWNER_ID, role: "owner" },
      { user: EDITOR_ID, role: "editor" },
      { user: VIEWER_ID, role: "viewer" },
    ],
    save: async function () {
      return this;
    },
  };

  t.mock.method(Workspace, "findById", () => ({ populate: async () => wsDoc }));

  // Role checks
  assert.ok(await workspaceService.getWorkspaceWithAccess({ _id: VIEWER_ID, role: "USER" }, wsDoc._id, "viewer"));
  await assert.rejects(
    () => workspaceService.getWorkspaceWithAccess({ _id: VIEWER_ID, role: "USER" }, wsDoc._id, "editor"),
    (err) => err.statusCode === 403 && err.code === "WORKSPACE_FORBIDDEN"
  );
  await assert.rejects(
    () => workspaceService.getWorkspaceWithAccess({ _id: EDITOR_ID, role: "USER" }, wsDoc._id, "admin"),
    (err) => err.statusCode === 403
  );
  await assert.rejects(
    () => workspaceService.getWorkspaceWithAccess({ _id: OUTSIDER_ID, role: "USER" }, wsDoc._id, "viewer"),
    (err) => err.statusCode === 403
  );

  // Cannot demote or remove owner
  await assert.rejects(
    () => workspaceService.updateMemberRole({ _id: OWNER_ID, role: "USER" }, wsDoc._id, OWNER_ID, { role: "admin" }),
    (err) => err.code === "CANNOT_MODIFY_OWNER"
  );
  await assert.rejects(
    () => workspaceService.removeMember({ _id: OWNER_ID, role: "USER" }, wsDoc._id, OWNER_ID),
    (err) => err.code === "CANNOT_REMOVE_OWNER"
  );

  // Plan quota blocks adding member beyond free limit (3)
  t.mock.method(User, "findById", () => ({ lean: async () => ({ _id: OWNER_ID, plan: "free" }) }));
  await assert.rejects(
    () => workspaceService.addMember({ _id: OWNER_ID, role: "USER" }, wsDoc._id, { email: "new@example.com", role: "viewer" }),
    (err) => err.statusCode === 403 && err.code === "PLAN_LIMIT_REACHED"
  );

  // Delete detaches workspace URLs
  let detached = false;
  t.mock.method(Url, "updateMany", async (filter, update) => {
    assert.equal(filter.workspace, wsDoc._id);
    assert.equal(update.$set.workspace, null);
    detached = true;
  });
  t.mock.method(Workspace, "deleteOne", async () => ({ deletedCount: 1 }));
  await workspaceService.deleteWorkspace({ _id: OWNER_ID, role: "USER" }, wsDoc._id);
  assert.equal(detached, true);
});
