const { z } = require("zod");
const { idParams, objectId, bodyTypeError } = require("./common");

const assignableRole = z.enum(["admin", "editor", "viewer"], {
  error: "Role must be admin, editor, or viewer",
});

const workspaceName = z
  .string({ error: "Workspace name is required" })
  .trim()
  .min(2, "Workspace name must be at least 2 characters")
  .max(60, "Workspace name cannot exceed 60 characters");

const workspaceSlug = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Slug must be at least 2 characters")
  .max(60, "Slug cannot exceed 60 characters")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug may only contain lowercase letters, numbers, and hyphens")
  .optional();

const createWorkspaceBody = z.strictObject(
  { name: workspaceName, slug: workspaceSlug },
  { error: bodyTypeError }
);

const updateWorkspaceBody = z.strictObject(
  { name: workspaceName },
  { error: bodyTypeError }
);

const addMemberBody = z.strictObject(
  {
    email: z.string({ error: "Email is required" }).trim().toLowerCase().pipe(z.email("Enter a valid email address")),
    role: assignableRole.default("viewer"),
  },
  { error: bodyTypeError }
);

const updateMemberBody = z.strictObject(
  { role: assignableRole },
  { error: bodyTypeError }
);

const memberParams = z.object({ id: objectId, userId: objectId });

module.exports = {
  idParams,
  memberParams,
  createWorkspaceBody,
  updateWorkspaceBody,
  addMemberBody,
  updateMemberBody,
};
