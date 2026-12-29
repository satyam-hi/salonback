import mongoose from "mongoose";

const partnerPointsTransactionSchema = new mongoose.Schema(
  {
    transactionId: { type: String, required: true, unique: true },
    partnerId: { type: String, required: true, index: true },
    appointmentId: { type: String, default: null },
    reviewId: { type: String, default: null },
    type: {
      type: String,
      enum: [
        "ORDER_COMPLETED",
        "PARTNER_CANCEL_AFTER_ACCEPT",
        "CUSTOMER_RATING",
        "ADMIN_ADJUSTMENT",
      ],
      required: true,
    },
    points: { type: Number, required: true },
    description: { type: String, default: "" },
    balanceAfter: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// Prevent duplicate completion/cancel points for the same appointment
partnerPointsTransactionSchema.index(
  { partnerId: 1, appointmentId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: {
      appointmentId: { $type: "string" },
      type: { $in: ["ORDER_COMPLETED", "PARTNER_CANCEL_AFTER_ACCEPT"] },
    },
  }
);

// Prevent duplicate rating points for the same review
partnerPointsTransactionSchema.index(
  { partnerId: 1, reviewId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: {
      reviewId: { $type: "string" },
      type: "CUSTOMER_RATING",
    },
  }
);

const PartnerPointsTransaction = mongoose.model(
  "PartnerPointsTransaction",
  partnerPointsTransactionSchema
);
export default PartnerPointsTransaction;
