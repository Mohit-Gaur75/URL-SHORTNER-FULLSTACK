const crypto = require("node:crypto");
const env = require("../config/env");
const User = require("../models/user.model");
const Url = require("../models/url.model");
const ApiKey = require("../models/apiKey.model");
const Webhook = require("../models/webhook.model");
const ActionToken = require("../models/actionToken.model");
const CustomDomain = require("../models/customDomain.model");
const linkCache = require("./linkCache.service");
const emailService = require("./email.service");
const password = require("../utils/password");
const tokens = require("../utils/tokens");
const sessions = require("./session.service");
const { AppError, ConflictError, AuthenticationError } = require("../utils/errors");

const hashActionToken = (raw) => crypto.createHash("sha256").update(raw).digest("hex");
const generateActionToken = () => crypto.randomBytes(32).toString("hex");

const toPublicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role || "USER",
  emailVerified: Boolean(user.emailVerified),
  plan: user.plan || "free",
});

async function issueActionToken(userId, purpose, ttlMs) {
  // Invalidate any previously unused token for the same user & purpose
  await ActionToken.updateMany(
    { user: userId, purpose, usedAt: null },
    { $set: { usedAt: new Date() } }
  );

  const rawToken = generateActionToken();
  await ActionToken.create({
    user: userId,
    purpose,
    tokenHash: hashActionToken(rawToken),
    expiresAt: new Date(Date.now() + ttlMs),
  });
  return rawToken;
}

async function consumeActionToken(rawToken, purpose) {
  const tokenHash = hashActionToken(rawToken);
  const now = new Date();
  const doc = await ActionToken.findOneAndUpdate(
    { tokenHash, purpose, usedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { lean: true }
  );
  if (!doc) {
    throw new AppError(400, "INVALID_OR_EXPIRED_TOKEN", "This link is invalid or has expired");
  }
  return doc;
}

async function register({ name, email, password: plainPassword }) {
  let user;
  try {
    user = await User.create({ name, email, password: plainPassword });
  } catch (err) {
    if (err.code === 11000) throw new ConflictError("Email is already registered", "EMAIL_TAKEN");
    throw err;
  }

  // Send verification email asynchronously without delaying or failing registration
  if (env.nodeEnv !== "test") {
    requestEmailVerification(user._id).catch(() => {});
  }

  return { user: toPublicUser(user), session: await sessions.startSession(user) };
}

async function requestEmailVerification(userId) {
  const user = await User.findById(userId);
  if (!user) throw new AuthenticationError("User not found");
  if (user.emailVerified) {
    return { sent: false, alreadyVerified: true };
  }

  const rawToken = await issueActionToken(
    user._id,
    "email_verification",
    env.emailVerificationTtlHours * 60 * 60 * 1000
  );
  await emailService.sendVerificationEmail({ to: user.email, name: user.name, token: rawToken });
  return { sent: true, alreadyVerified: false };
}

async function verifyEmail(rawToken) {
  const doc = await consumeActionToken(rawToken, "email_verification");
  const user = await User.findByIdAndUpdate(
    doc.user,
    { $set: { emailVerified: true, emailVerifiedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!user) {
    throw new AppError(400, "INVALID_OR_EXPIRED_TOKEN", "Account no longer exists");
  }
  return { user: toPublicUser(user) };
}

async function requestPasswordReset(email) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail });
  if (!user) {
    // Always return the same response so registered emails cannot be enumerated
    return { sent: true, user: null };
  }

  const rawToken = await issueActionToken(
    user._id,
    "password_reset",
    env.passwordResetTtlMinutes * 60 * 1000
  );
  await emailService.sendPasswordResetEmail({ to: user.email, name: user.name, token: rawToken });
  return { sent: true, user };
}

async function resetPassword(rawToken, newPassword) {
  const doc = await consumeActionToken(rawToken, "password_reset");
  const user = await User.findById(doc.user).select("+password");
  if (!user) {
    throw new AppError(400, "INVALID_OR_EXPIRED_TOKEN", "Account no longer exists");
  }

  user.password = newPassword;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();

  await sessions.endAllSessions(user._id);
  return { user: toPublicUser(user) };
}

async function login({ email, password: plainPassword }) {
  const user = await User.findOne({ email: email.trim().toLowerCase() }).select("+password");

  // ALWAYS run one bcrypt comparison, even when the email doesn't exist. Skipping
  // it would make "no such user" answer instantly and "wrong password" take a
  // quarter of a second, and that difference reveals which emails are registered.
  const passwordMatches = await password.verifyPassword(plainPassword, user?.password ?? password.DUMMY_HASH);

  // Same message for "no such user" and "wrong password"
  if (!user || !passwordMatches) {
    throw new AuthenticationError("Invalid email or password", "INVALID_CREDENTIALS");
  }
  return { user: toPublicUser(user), session: await sessions.startSession(user) };
}

async function refresh(rawRefreshToken) {
  const { user, session } = await sessions.rotateSession(rawRefreshToken);
  return { user: toPublicUser(user), session };
}

const logout = (rawRefreshToken) => sessions.endSession(rawRefreshToken);
const logoutEverywhere = (userId) => sessions.endAllSessions(userId);

// Turns an access token into a user document, or throws 401.
async function authenticateToken(token) {
  let payload;
  try {
    payload = tokens.verifyAccessToken(token); // signature, expiry, issuer, algorithm
  } catch (err) {
    // "expired" vs "invalid" lets a client decide whether to refresh the session
    // or send the user back to the login page.
    if (err.name === "TokenExpiredError") throw new AuthenticationError("Token has expired", "TOKEN_EXPIRED");
    throw new AuthenticationError("Invalid token", "INVALID_TOKEN");
  }

  // Load the user, so a deleted account can't keep using an old token
  const user = await User.findById(payload.sub);
  if (!user) throw new AuthenticationError("Not authenticated");

  // "Log out everywhere" raised the user's tokenVersion after this token was issued
  if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) {
    throw new AuthenticationError("Session was ended", "TOKEN_REVOKED");
  }
  return user;
}

async function updateProfile(userId, { name }) {
  const user = await User.findByIdAndUpdate(userId, { name }, { new: true });
  if (!user) throw new AuthenticationError("User not found");
  return toPublicUser(user);
}

async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await User.findById(userId).select("+password");
  if (!user) throw new AuthenticationError("User not found");

  const matches = await password.verifyPassword(currentPassword, user.password);
  if (!matches) {
    throw new AuthenticationError("Current password is incorrect", "INVALID_CREDENTIALS");
  }

  user.password = newPassword;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();

  await sessions.endAllSessions(userId);
  const session = await sessions.startSession(user);
  return { user: toPublicUser(user), session };
}

async function deleteAccount(userId, currentPassword) {
  const user = await User.findById(userId).select("+password");
  if (!user) throw new AuthenticationError("User not found");

  const matches = await password.verifyPassword(currentPassword, user.password);
  if (!matches) {
    throw new AuthenticationError("Password is incorrect", "INVALID_CREDENTIALS");
  }

  // End all active user sessions and refresh tokens
  await sessions.endAllSessions(userId);

  // Invalidate any active cache keys for the user's URLs before soft-deleting
  const userUrls = await Url.find({ user: userId, status: { $ne: "deleted" } }, { shortCode: 1 }).lean();
  await Promise.all(userUrls.map((url) => linkCache.invalidate(url.shortCode)));

  // Soft-delete user's links and remove associated API keys, webhooks, action tokens, and domains
  await Promise.all([
    Url.updateMany({ user: userId }, { $set: { status: "deleted" } }),
    ApiKey.deleteMany({ user: userId }),
    Webhook.deleteMany({ user: userId }),
    ActionToken.deleteMany({ user: userId }),
    CustomDomain.deleteMany({ user: userId }),
  ]);

  // Delete user document
  await User.findByIdAndDelete(userId);

  return true;
}

module.exports = {
  register,
  login,
  refresh,
  logout,
  logoutEverywhere,
  updateProfile,
  changePassword,
  deleteAccount,
  requestEmailVerification,
  verifyEmail,
  requestPasswordReset,
  resetPassword,
  authenticateToken,
  toPublicUser,
};
