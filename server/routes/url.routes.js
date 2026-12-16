const router = require("express").Router();
const {
  createUrl,
  bulkCreateUrls,
  bulkActionUrls,
  listUrls,
  getUrl,
  updateUrl,
  deleteUrl,
  restoreUrl,
  verifyPassword,
  checkHealth,
} = require("../controllers/url.controller");
const analytics = require("../controllers/analytics.controller");
const { analyticsQuery, eventsQuery } = require("../validators/analytics.validator");
const {
  createUrlBody,
  updateUrlBody,
  listUrlsQuery,
  bulkCreateUrlBody,
  bulkActionBody,
  verifyPasswordBody,
} = require("../validators/url.validator");
const { idParams } = require("../validators/common");
const validate = require("../middleware/validate");
const authenticate = require("../middleware/authenticate");
const noStore = require("../middleware/noStore");
const optionalAuthenticate = require("../middleware/optionalAuthenticate");
const { createLink, manageLinks, analytics: analyticsLimit } = require("../middleware/rateLimit");

router.use(noStore);

router.post("/", optionalAuthenticate, createLink, validate({ body: createUrlBody }), createUrl);
router.post("/bulk", authenticate, createLink, validate({ body: bulkCreateUrlBody }), bulkCreateUrls);
router.post("/bulk/action", authenticate, manageLinks, validate({ body: bulkActionBody }), bulkActionUrls);
router.post("/verify-password/:code", createLink, validate({ body: verifyPasswordBody }), verifyPassword);

router.get("/", authenticate, manageLinks, validate({ query: listUrlsQuery }), listUrls);
router.get("/:id", authenticate, manageLinks, validate({ params: idParams }), getUrl);
router.patch("/:id", authenticate, manageLinks, validate({ params: idParams, body: updateUrlBody }), updateUrl);
router.patch("/:id/restore", authenticate, manageLinks, validate({ params: idParams }), restoreUrl);
router.post("/:id/health", authenticate, manageLinks, validate({ params: idParams }), checkHealth);
router.delete("/:id", authenticate, manageLinks, validate({ params: idParams }), deleteUrl);

router.get("/:id/analytics", authenticate, analyticsLimit, validate({ params: idParams, query: eventsQuery }), analytics.listClicks);
router.get("/:id/analytics/summary", authenticate, analyticsLimit, validate({ params: idParams, query: analyticsQuery }), analytics.getSummary);
router.get("/:id/analytics/timeseries", authenticate, analyticsLimit, validate({ params: idParams, query: analyticsQuery }), analytics.getTimeseries);

module.exports = router;
