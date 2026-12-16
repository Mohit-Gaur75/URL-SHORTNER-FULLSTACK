const router = require("express").Router();
const controller = require("../controllers/workspace.controller");
const {
  idParams,
  memberParams,
  createWorkspaceBody,
  updateWorkspaceBody,
  addMemberBody,
  updateMemberBody,
} = require("../validators/workspace.validator");
const validate = require("../middleware/validate");
const authenticate = require("../middleware/authenticate");
const noStore = require("../middleware/noStore");
const { manageLinks } = require("../middleware/rateLimit");

router.use(noStore);
router.use(authenticate);

router.get("/", manageLinks, controller.listWorkspaces);
router.post("/", manageLinks, validate({ body: createWorkspaceBody }), controller.createWorkspace);
router.get("/:id", manageLinks, validate({ params: idParams }), controller.getWorkspace);
router.patch("/:id", manageLinks, validate({ params: idParams, body: updateWorkspaceBody }), controller.updateWorkspace);
router.delete("/:id", manageLinks, validate({ params: idParams }), controller.deleteWorkspace);

router.post("/:id/members", manageLinks, validate({ params: idParams, body: addMemberBody }), controller.addMember);
router.patch("/:id/members/:userId", manageLinks, validate({ params: memberParams, body: updateMemberBody }), controller.updateMemberRole);
router.delete("/:id/members/:userId", manageLinks, validate({ params: memberParams }), controller.removeMember);

module.exports = router;
