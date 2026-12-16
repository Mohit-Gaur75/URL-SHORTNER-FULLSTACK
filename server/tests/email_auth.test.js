// Run with: npm test
process.env.NODE_ENV = "test";
process.env.MONGO_URI = "mongodb://127.0.0.1:1/test";
process.env.JWT_SECRET = "t".repeat(40);
process.env.BASE_URL = "http://localhost:5000";

const test = require("node:test");
const assert = require("node:assert/strict");

const User = require("../models/user.model");
const ActionToken = require("../models/actionToken.model");
const AuditLog = require("../models/auditLog.model");
const authService = require("../services/auth.service");
const emailService = require("../services/email.service");
const sessionService = require("../services/session.service");
const { tokenBody, forgotPasswordBody, resetPasswordBody } = require("../validators/auth.validator");

test("auth email/password-reset validators enforce token and password constraints", () => {
  assert.throws(() => tokenBody.parse({ token: "short" }), /Invalid token/);
  assert.equal(tokenBody.parse({ token: "a".repeat(32) }).token.length, 32);
  assert.equal(forgotPasswordBody.parse({ email: "User@Example.COM" }).email, "user@example.com");
  assert.throws(() => resetPasswordBody.parse({ token: "a".repeat(32), newPassword: "123" }), /at least 8/);
});

test("AuditLog accepts email verification and password reset actions", () => {
  for (const action of ["EMAIL_VERIFIED", "PASSWORD_RESET_REQUESTED", "PASSWORD_RESET_COMPLETED"]) {
    assert.ok(AuditLog.AUDIT_ACTIONS.includes(action));
    assert.equal(new AuditLog({ action }).validateSync(), undefined);
  }
});

test("email verification issues hashed single-use token and marks user verified", async (t) => {
  const sent = [];
  emailService.setEmailTransport(async (msg) => {
    sent.push(msg);
    return { sent: true };
  });
  t.after(() => emailService.setEmailTransport(null));

  const storedTokens = [];
  t.mock.method(User, "findById", async () => ({
    _id: "507f1f77bcf86cd799439011",
    name: "Alice",
    email: "alice@example.com",
    emailVerified: false,
  }));
  t.mock.method(ActionToken, "updateMany", async () => ({ modifiedCount: 0 }));
  t.mock.method(ActionToken, "create", async (doc) => {
    storedTokens.push(doc);
    return doc;
  });

  const reqResult = await authService.requestEmailVerification("507f1f77bcf86cd799439011");
  assert.deepEqual(reqResult, { sent: true, alreadyVerified: false });
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /verify-email\?token=/);
  const rawToken = new URL(sent[0].text.match(/http\S+/)[0]).searchParams.get("token");
  assert.ok(rawToken && rawToken.length === 64);
  assert.notEqual(storedTokens[0].tokenHash, rawToken, "Raw token must never be stored in DB");

  // Consume token -> marks emailVerified true
  t.mock.method(ActionToken, "findOneAndUpdate", async (filter) => {
    if (filter.tokenHash === storedTokens[0].tokenHash && filter.purpose === "email_verification") {
      return { user: "507f1f77bcf86cd799439011" };
    }
    return null;
  });
  t.mock.method(User, "findByIdAndUpdate", async () => ({
    _id: "507f1f77bcf86cd799439011",
    name: "Alice",
    email: "alice@example.com",
    role: "USER",
    emailVerified: true,
  }));

  const verifyRes = await authService.verifyEmail(rawToken);
  assert.equal(verifyRes.user.emailVerified, true);

  await assert.rejects(
    () => authService.verifyEmail("b".repeat(64)),
    (err) => err.code === "INVALID_OR_EXPIRED_TOKEN"
  );
});

test("password reset hides unknown emails, hashes tokens, updates password, and revokes sessions", async (t) => {
  const sent = [];
  emailService.setEmailTransport(async (msg) => {
    sent.push(msg);
    return { sent: true };
  });
  t.after(() => emailService.setEmailTransport(null));

  // Unknown email returns sent: true without sending mail
  t.mock.method(User, "findOne", async () => null);
  const unknown = await authService.requestPasswordReset("nobody@example.com");
  assert.equal(unknown.sent, true);
  assert.equal(unknown.user, null);
  assert.equal(sent.length, 0);

  // Known email issues reset link and updates password + revokes all sessions
  t.mock.restoreAll();
  const userDoc = {
    _id: "507f1f77bcf86cd799439011",
    name: "Bob",
    email: "bob@example.com",
    password: "old",
    tokenVersion: 1,
    save: async function () {
      return this;
    },
  };
  let storedHash = null;
  let sessionsRevoked = false;
  t.mock.method(User, "findOne", async () => userDoc);
  t.mock.method(ActionToken, "updateMany", async () => ({ modifiedCount: 0 }));
  t.mock.method(ActionToken, "create", async (doc) => {
    storedHash = doc.tokenHash;
    return doc;
  });
  t.mock.method(ActionToken, "findOneAndUpdate", async (filter) =>
    filter.tokenHash === storedHash && filter.purpose === "password_reset" ? { user: userDoc._id } : null
  );
  t.mock.method(User, "findById", () => ({
    select: async () => userDoc,
  }));
  t.mock.method(sessionService, "endAllSessions", async () => {
    sessionsRevoked = true;
  });

  await authService.requestPasswordReset("bob@example.com");
  assert.equal(sent.length, 1);
  const rawReset = new URL(sent[0].text.match(/http\S+/)[0]).searchParams.get("token");

  await authService.resetPassword(rawReset, "BrandNewSecurePass123!");
  assert.equal(userDoc.password, "BrandNewSecurePass123!");
  assert.equal(userDoc.tokenVersion, 2);
  assert.equal(sessionsRevoked, true);
});
