const User = require("../models/user.model");
const Url = require("../models/url.model");
const ApiKey = require("../models/apiKey.model");
const Webhook = require("../models/webhook.model");
const linkCache = require("./linkCache.service");
const password = require("../utils/password");
const tokens = require("../utils/tokens");
const sessions = require("./session.service");
const { ConflictError, AuthenticationError } = require("../utils/errors");

const toPublicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role || "USER",
});

async function register({ name, email, password: plainPassword }) {
  let user;
  try {
    user = await User.create({ name, email, password: plainPassword });
  } catch (err) {
    if (err.code === 11000) throw new ConflictError("Email is already registered", "EMAIL_TAKEN");
    throw err;
  }
  return { user: toPublicUser(user), session: await sessions.startSession(user) };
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

  // Soft-delete user's links and remove associated API keys and webhooks
  await Promise.all([
    Url.updateMany({ user: userId }, { $set: { status: "deleted" } }),
    ApiKey.deleteMany({ user: userId }),
    Webhook.deleteMany({ user: userId }),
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
  authenticateToken,
  toPublicUser,
};
