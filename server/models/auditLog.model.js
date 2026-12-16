const mongoose = require("mongoose");

const AUDIT_ACTIONS = [
  "AUTH_REGISTER",
  "AUTH_LOGIN",
  "AUTH_LOGOUT",
  "AUTH_LOGOUT_ALL",
  "EMAIL_VERIFIED",
  "PASSWORD_CHANGE",
  "PASSWORD_RESET_REQUESTED",
  "PASSWORD_RESET_COMPLETED",
  "PROFILE_UPDATE",
  "ACCOUNT_DELETE",
  "API_KEY_CREATED",
  "API_KEY_REVOKED",
  "URL_CREATE",
  "URL_BULK_CREATE",
  "URL_BULK_UPDATE",
  "URL_UPDATE",
  "URL_DELETE",
  "URL_RESTORE",
  "URL_ARCHIVE",
  "URL_HEALTH_CHECK",
  "WEBHOOK_CREATED",
  "WEBHOOK_UPDATED",
  "WEBHOOK_DELETED",
  "WEBHOOK_TESTED",
  "DOMAIN_ADDED",
  "DOMAIN_VERIFIED",
  "DOMAIN_DELETED",
  "WORKSPACE_CREATED",
  "WORKSPACE_UPDATED",
  "WORKSPACE_DELETED",
  "WORKSPACE_MEMBER_ADDED",
  "WORKSPACE_MEMBER_UPDATED",
  "WORKSPACE_MEMBER_REMOVED",
  "PLAN_CHANGED",
  "SUBSCRIPTION_CANCELED",
];

const auditLogSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    action: { type: String, required: true, enum: AUDIT_ACTIONS },
    resourceType: { type: String, default: null },
    resourceId: { type: String, default: null },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    ip: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  }
);

auditLogSchema.index({ user: 1, createdAt: -1 });
// Retention policy: automatically expire audit logs after 90 days
auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

module.exports = mongoose.model("AuditLog", auditLogSchema);
module.exports.AUDIT_ACTIONS = AUDIT_ACTIONS;
