import mongoose from "mongoose";

const pushSubscriptionSchema = new mongoose.Schema(
  {
    subscriptionId: { type: String, required: true, unique: true, index: true },
    userRole: {
      type: String,
      enum: ["customer", "partner"],
      required: true,
      index: true,
    },
    userId: { type: String, required: true, index: true }, // suid or sprovid
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    expirationTime: { type: Number, default: null },
    userAgent: { type: String, default: "" },
    deviceLabel: { type: String, default: "" },
    isActive: { type: Boolean, default: true, index: true },
    lastSuccessAt: { type: Date, default: null },
    lastFailureAt: { type: Date, default: null },
    failureReason: { type: String, default: "" },
    failureCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

pushSubscriptionSchema.index({ userRole: 1, userId: 1, isActive: 1 });

const PushSubscription = mongoose.model("PushSubscription", pushSubscriptionSchema);
export default PushSubscription;
