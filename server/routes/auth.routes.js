const router = require("express").Router();
const cookieParser = require("cookie-parser");
const controller = require("../controllers/auth.controller");
const apiKeyController = require("../controllers/apiKey.controller");
const {
  registerBody,
  loginBody,
  updateProfileBody,
  changePasswordBody,
  deleteAccountBody,
  tokenBody,
  forgotPasswordBody,
  resetPasswordBody,
} = require("../validators/auth.validator");
const { createApiKeyBody, idParams } = require("../validators/apiKey.validator");
const validate = require("../middleware/validate");
const authenticate = require("../middleware/authenticate");
const noStore = require("../middleware/noStore");
const requireCsrfHeader = require("../middleware/requireCsrfHeader");
const limits = require("../middleware/rateLimit");

// Cookies are only read on /api/auth, so the redirect route never pays for parsing them.
router.use(cookieParser());
// Responses here carry tokens: no browser or proxy may store them.
router.use(noStore);

router.post("/register", limits.register, validate({ body: registerBody }), controller.register);
// Both run BEFORE validation, so malformed attempts count too.
router.post("/login", limits.loginPerIp, limits.loginPerAccount, validate({ body: loginBody }), controller.login);
router.post("/refresh", limits.refresh, requireCsrfHeader, controller.refresh);
router.post("/logout", limits.refresh, requireCsrfHeader, controller.logout);
router.post("/logout-all", authenticate, requireCsrfHeader, controller.logoutEverywhere);
router.get("/me", authenticate, controller.getMe);
router.patch("/profile", authenticate, validate({ body: updateProfileBody }), controller.updateProfile);
router.post("/change-password", authenticate, requireCsrfHeader, validate({ body: changePasswordBody }), controller.changePassword);
router.delete("/account", authenticate, requireCsrfHeader, validate({ body: deleteAccountBody }), controller.deleteAccount);
router.post("/request-verification", authenticate, limits.passwordReset, controller.requestVerification);
router.post("/verify-email", validate({ body: tokenBody }), controller.verifyEmail);
router.post("/forgot-password", limits.passwordReset, validate({ body: forgotPasswordBody }), controller.forgotPassword);
router.post("/reset-password", limits.passwordReset, validate({ body: resetPasswordBody }), controller.resetPassword);
router.get("/audit", authenticate, controller.getAuditLogs);

// Personal Access Tokens / API Keys
router.get("/api-keys", authenticate, apiKeyController.listApiKeys);
router.post("/api-keys", authenticate, requireCsrfHeader, validate({ body: createApiKeyBody }), apiKeyController.createApiKey);
router.delete("/api-keys/:id", authenticate, requireCsrfHeader, validate({ params: idParams }), apiKeyController.revokeApiKey);

module.exports = router;
