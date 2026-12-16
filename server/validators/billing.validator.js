const { z } = require("zod");
const { PLAN_IDS } = require("../utils/plans");
const { bodyTypeError } = require("./common");

const checkoutBody = z.strictObject(
  {
    plan: z.enum(PLAN_IDS, {
      error: `plan must be one of: ${PLAN_IDS.join(", ")}`,
    }),
  },
  { error: bodyTypeError }
);

module.exports = { checkoutBody };
