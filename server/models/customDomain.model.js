const mongoose = require("mongoose");

const DOMAIN_STATUSES = ["pending", "verified", "failed"];

const customDomainSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    domain: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 253,
    },
    verificationToken: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: DOMAIN_STATUSES,
      default: "pending",
      index: true,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    lastCheckedAt: {
      type: Date,
      default: null,
    },
    lastError: {
      type: String,
      default: null,
      maxlength: 300,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("CustomDomain", customDomainSchema);
module.exports.DOMAIN_STATUSES = DOMAIN_STATUSES;
