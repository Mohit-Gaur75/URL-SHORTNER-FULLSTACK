const mongoose = require("mongoose");

const TOKEN_PURPOSES = ["email_verification", "password_reset"];

const actionTokenSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    purpose: {
      type: String,
      enum: TOKEN_PURPOSES,
      required: true,
      index: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    usedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  }
);

actionTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
actionTokenSchema.index({ user: 1, purpose: 1, usedAt: 1 });

module.exports = mongoose.model("ActionToken", actionTokenSchema);
module.exports.TOKEN_PURPOSES = TOKEN_PURPOSES;
