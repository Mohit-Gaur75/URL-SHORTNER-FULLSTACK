const router = require("express").Router();
const controller = require("../controllers/billing.controller");
const { checkoutBody } = require("../validators/billing.validator");
const validate = require("../middleware/validate");
const authenticate = require("../middleware/authenticate");
const noStore = require("../middleware/noStore");
const { manageLinks } = require("../middleware/rateLimit");

router.use(noStore);

router.get("/plans", controller.listPlans);
router.get("/summary", authenticate, manageLinks, controller.getSummary);
router.post("/checkout", authenticate, manageLinks, validate({ body: checkoutBody }), controller.checkout);
router.post("/cancel", authenticate, manageLinks, controller.cancel);

module.exports = router;
