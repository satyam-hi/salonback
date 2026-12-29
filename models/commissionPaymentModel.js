import mongoose from "mongoose";

const commissionPaymentSchema = new mongoose.Schema(
  {
    paymentId: { type: String, required: true, unique: true, index: true },
    partnerId: { type: String, required: true, index: true },
    partnerName: { type: String, default: "" },
    salesAmountCovered: { type: Number, required: true },
    commissionRate: { type: Number, required: true },
    amountDue: { type: Number, required: true },
    currency: { type: String, default: "INR" },
    status: {
      type: String,
      enum: ["PENDING", "PAID", "FAILED"],
      default: "PENDING",
      index: true,
    },
    paymentGateway: {
      type: String,
      enum: ["razorpay", "demo_verified", "manual_admin", null],
      default: null,
    },
    razorpayOrderId: { type: String, default: "" },
    razorpayPaymentId: { type: String, default: "" },
    razorpaySignature: { type: String, default: "" },
    transactionReference: { type: String, default: "" },
    ledgerIds: [{ type: String }],
    attempts: [
      {
        status: String,
        gateway: String,
        reference: String,
        reason: String,
        at: { type: Date, default: Date.now },
      },
    ],
    failureReason: { type: String, default: "" },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const CommissionPayment = mongoose.model(
  "CommissionPayment",
  commissionPaymentSchema
);
export default CommissionPayment;
