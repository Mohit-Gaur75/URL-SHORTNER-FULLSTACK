const router = require("express").Router();
const controller = require("../controllers/domain.controller");
const { addDomainBody, idParams } = require("../validators/domain.validator");
const validate = require("../middleware/validate");
const authenticate = require("../middleware/authenticate");
const noStore = require("../middleware/noStore");
const { manageLinks } = require("../middleware/rateLimit");

router.use(noStore);
router.use(authenticate);

router.get("/", manageLinks, controller.listDomains);
router.post("/", manageLinks, validate({ body: addDomainBody }), controller.addDomain);
router.post("/:id/verify", manageLinks, validate({ params: idParams }), controller.verifyDomain);
router.delete("/:id", manageLinks, validate({ params: idParams }), controller.deleteDomain);

module.exports = router;
